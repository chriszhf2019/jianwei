import React, { useEffect, useRef, useState, useMemo } from 'react';
import * as d3 from 'd3';
import { NewsArticle, PrimaryNavTab } from '../../types';
import {
  GitMerge,
  Sparkles,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ArrowRight,
  Clock,
  Search,
  Info,
  Zap,
  TrendingUp,
  X,
  ChevronRight,
  ThumbsUp,
  ThumbsDown,
  BadgeCheck,
  Quote,
  Copy,
  ExternalLink,
} from 'lucide-react';
import { apiFetch } from '../../utils/apiClient';
import { cleanDisplayText } from '../../utils/textIntegrity';
import { mediaProfile } from '../../utils/mediaAuthority';

export interface RippleItem {
  horizon: string;
  title: string;
  description: string;
  affectedSectors?: string[];
  confidenceScore?: number;
}

export interface ButterflyNode extends d3.SimulationNodeDatum {
  id: string;
  label: string;
  type: 'root' | 'cause' | 'ripple1' | 'ripple2' | 'ripple3' | 'structure' | 'impact' | 'entity' | 'related_news';
  tierLabel: string;
  timeWindow?: string;
  confidence?: number;
  description: string;
  category?: string;
  sectors?: string[];
  factIds?: string[];
  evidenceQuote?: string;
  evidenceVerified?: boolean;
  matchedArticle?: NewsArticle;
  term?: string;
  radius: number;
  color: string;
  borderColor: string;
  iconSymbol?: string;
}

export interface ButterflyLink extends d3.SimulationLinkDatum<ButterflyNode> {
  source: string | ButterflyNode;
  target: string | ButterflyNode;
  label: string;
  weight?: number;
  dashed?: boolean;
}

interface ButterflyEffectGraphProps {
  article: NewsArticle;
  contextArticles?: NewsArticle[];
  onOpenArticle?: (article: NewsArticle) => void;
  onOpenTermExplain?: (term: string) => void;
  onNavigateTab?: (tab: PrimaryNavTab) => void;
  onSelectTab?: (tab: import('../../types').CognitiveDetailTab) => void;
  /** 触发 /api/enrich 生成因果图谱；未提供时只展示空态说明。 */
  onRequestDeepAnalysis?: () => void;
  deepAnalysisLoading?: boolean;
}

type FilterType = 'all' | 'cause' | 'ripple1' | 'ripple2' | 'ripple3' | 'structure' | 'impact' | 'entity' | 'related_news';

/**
 * 层级配色：严格按时间递进使用统一冷暖色谱。
 * 紫（根因）→ 橙（始发 E₀）→ 浅蓝（一阶）→ 深蓝（二阶）→ 墨绿（三阶终局）。
 * 实体与关联新闻使用中性偏色，确保任何两层之间都不撞色。
 */
const TIER_META: Record<
  ButterflyNode['type'],
  { color: string; borderColor: string; iconSymbol: string; tierLabel: string; radius: number; category: string; defaultWindow: string }
> = {
  cause: {
    color: '#7c3aed', borderColor: '#5b21b6', iconSymbol: '⚡', tierLabel: '始发根因',
    radius: 24, category: '始发因果', defaultWindow: '前置因果',
  },
  root: {
    color: '#ea580c', borderColor: '#c2410c', iconSymbol: '🦋', tierLabel: '始发种子事件 E₀',
    radius: 34, category: '核心新闻', defaultWindow: 'T₀ 现时触发',
  },
  ripple1: {
    color: '#38bdf8', borderColor: '#0284c7', iconSymbol: '🌊', tierLabel: '一阶直接冲击',
    radius: 22, category: '直接冲击', defaultWindow: '1-3个月',
  },
  ripple2: {
    color: '#2563eb', borderColor: '#1d4ed8', iconSymbol: '⚙️', tierLabel: '二阶连锁发酵',
    radius: 20, category: '竞争与替代', defaultWindow: '3-12个月',
  },
  ripple3: {
    color: '#047857', borderColor: '#065f46', iconSymbol: '🌲', tierLabel: '三阶远期终局',
    radius: 18, category: '宏观终局', defaultWindow: '1-3年',
  },
  // —— 无 AI 时的“事件结构图”图层：只表达文中已陈述的变化/影响，不代表因果推断 ——
  structure: {
    color: '#0d9488', borderColor: '#0f766e', iconSymbol: '🧩', tierLabel: '事件结构 · 核心变化',
    radius: 20, category: '结构变化', defaultWindow: '事实结构',
  },
  impact: {
    color: '#78716c', borderColor: '#57534e', iconSymbol: '🎯', tierLabel: '事件结构 · 影响面',
    radius: 19, category: '影响面', defaultWindow: '事实影响',
  },
  entity: {
    color: '#b45309', borderColor: '#92400e', iconSymbol: '💡', tierLabel: '认知实体 / 核心概念',
    radius: 17, category: '实体词条', defaultWindow: '常态认知',
  },
  related_news: {
    color: '#64748b', borderColor: '#475569', iconSymbol: '📰', tierLabel: '跨新闻连带事件',
    radius: 19, category: '关联情报', defaultWindow: '跨时空关联',
  },
};

const CAUSAL_LEGEND_ITEMS: Array<{ type: ButterflyNode['type']; label: string }> = [
  { type: 'cause', label: '始发根因（紫）' },
  { type: 'root', label: '始发种子事件 E₀（橙）' },
  { type: 'ripple1', label: '一阶直接冲击 · 1-3月（浅蓝）' },
  { type: 'ripple2', label: '二阶连锁发酵 · 3-12月（深蓝）' },
  { type: 'ripple3', label: '三阶远期终局 · 1-3年（墨绿）' },
  { type: 'entity', label: '认知实体 / 概念（琥珀）' },
  { type: 'related_news', label: '关联外部新闻（灰蓝）' },
];

/** 结构图图例：与因果图彻底区分，避免把“事实结构”误读成“因果推演”。 */
const STRUCTURE_LEGEND_ITEMS: Array<{ type: ButterflyNode['type']; label: string }> = [
  { type: 'cause', label: '上游动因（紫）' },
  { type: 'root', label: '事件主体 E₀（橙）' },
  { type: 'structure', label: '核心变化 · 文中已陈述（青）' },
  { type: 'impact', label: '影响面 · 文中已陈述（灰）' },
  { type: 'entity', label: '关联实体（琥珀）' },
  { type: 'related_news', label: '关联外部新闻（灰蓝）' },
];

/** 把过长节点标题折成最多两行，避免 SVG 里被硬截断成看不懂的半句。 */
function wrapLabel(label: string, perLine: number): string[] {
  const s = String(label || '').trim();
  if (!s) return [''];
  if (s.length <= perLine) return [s];
  const second = s.slice(perLine);
  return [s.slice(0, perLine), second.length > perLine ? `${second.slice(0, perLine - 1)}…` : second];
}

/** 常见 LaTeX 符号的直接映射；不引入 MathJax 体积，只处理新闻里会出现的简单公式。 */
const MATH_SYMBOLS: Array<[RegExp, string]> = [
  [/\\times/g, '×'], [/\\cdot/g, '·'], [/\\pm/g, '±'], [/\\approx/g, '≈'],
  [/\\leq?/g, '≤'], [/\\geq?/g, '≥'], [/\\neq/g, '≠'], [/\\to/g, '→'],
  [/\\rightarrow/g, '→'], [/\\Rightarrow/g, '⇒'], [/\\Delta/g, 'Δ'],
  [/\\alpha/g, 'α'], [/\\beta/g, 'β'], [/\\gamma/g, 'γ'], [/\\%/, '%'],
  [/^\\text\{(.+)\}$/, '$1'], [/^\\mathrm\{(.+)\}$/, '$1'],
];

/** 极简 $...$ 渲染：支持上下标与常见符号，避免把 $E_0$ 原样漏给用户。 */
function renderMath(src: string): React.ReactNode {
  let text = String(src || '');
  for (const [pattern, replacement] of MATH_SYMBOLS) text = text.replace(pattern, replacement);
  const out: React.ReactNode[] = [];
  let buffer = '';
  let i = 0;
  const flush = () => {
    if (!buffer) return;
    out.push(<React.Fragment key={`m-${out.length}`}>{buffer}</React.Fragment>);
    buffer = '';
  };
  while (i < text.length) {
    const ch = text[i];
    if (ch === '_' || ch === '^') {
      flush();
      let j = i + 1;
      let group = '';
      if (text[j] === '{') {
        j += 1;
        while (j < text.length && text[j] !== '}') {
          group += text[j];
          j += 1;
        }
        j += 1;
      } else {
        group = text[j] || '';
        j += 1;
      }
      out.push(ch === '_' ? <sub key={`m-${out.length}`}>{group}</sub> : <sup key={`m-${out.length}`}>{group}</sup>);
      i = j;
    } else {
      buffer += ch;
      i += 1;
    }
  }
  flush();
  return out;
}

/**
 * 轻量富文本渲染：处理 **加粗**、`行内代码`、$公式$。
 * 组件里不再直接输出 Markdown/LaTeX 原文，避免“$E_0$”“**…”裸露。
 */
function renderInlineRich(text: string): React.ReactNode {
  const parts = String(text || '').split(/(\$[^$]+\$|\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, index) => {
    if (!part) return null;
    if (part.length > 2 && part.startsWith('$') && part.endsWith('$')) {
      return (
        <span key={`rich-${index}`} className="font-mono text-stone-900">
          {renderMath(part.slice(1, -1))}
        </span>
      );
    }
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      return <strong key={`rich-${index}`} className="font-bold text-stone-950">{part.slice(2, -2)}</strong>;
    }
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={`rich-${index}`} className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[0.92em] text-stone-800">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={`rich-${index}`}>{part}</React.Fragment>;
  });
}

function clipLabel(text: string, max = 24): string {
  const s = String(text || '').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function linkId(value: string | ButterflyNode): string {
  return typeof value === 'string' ? value : value.id;
}

function externalHttpUrl(value?: string | null): string | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export const ButterflyEffectGraph: React.FC<ButterflyEffectGraphProps> = ({
  article,
  contextArticles = [],
  onOpenArticle,
  onOpenTermExplain,
  onNavigateTab,
  onSelectTab,
  onRequestDeepAnalysis,
  deepAnalysisLoading = false,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);

  const [selectedNode, setSelectedNode] = useState<ButterflyNode | null>(null);
  const [activeFilter, setActiveFilter] = useState<FilterType>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [isPhysicsActive, setIsPhysicsActive] = useState(true);
  const [graphDimensions, setGraphDimensions] = useState({ width: 960, height: 560 });
  const [myFeedback, setMyFeedback] = useState<Record<string, 'accurate' | 'weak'>>({});
  const [feedbackStats, setFeedbackStats] = useState<Record<string, { accurate: number; weak: number }>>({});
  const [feedbackPending, setFeedbackPending] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState('');
  // 统计口径：默认全部时间/全部角色，可切近 30 天与按用户角色查看
  const [feedbackWindow, setFeedbackWindow] = useState<0 | 30>(0);
  const [feedbackRole, setFeedbackRole] = useState<'all' | 'admin' | 'analyst' | 'editor' | 'viewer'>('all');
  const [feedbackScope, setFeedbackScope] = useState<{ windowDays: number | null; role: string | null }>({
    windowDays: null,
    role: null,
  });
  const [feedbackRefresh, setFeedbackRefresh] = useState(0);
  const [copied, setCopied] = useState(false);

  // 切换文章时关闭上一篇文章的节点抽屉
  useEffect(() => {
    setSelectedNode(null);
  }, [article.id]);

  // 读取当前用户在本节点反馈上的选择 + 按当前口径的聚合统计
  useEffect(() => {
    let cancelled = false;
    setMyFeedback({});
    setFeedbackStats({});
    setFeedbackError('');
    const params = new URLSearchParams({ articleId: article.id });
    if (feedbackWindow > 0) params.set('windowDays', String(feedbackWindow));
    if (feedbackRole !== 'all') params.set('role', feedbackRole);
    apiFetch(`/api/causal-feedback?${params.toString()}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        const mine: Record<string, 'accurate' | 'weak'> = {};
        for (const entry of Array.isArray(json.mine) ? json.mine : []) {
          if (entry?.nodeId) mine[String(entry.nodeId)] = entry.verdict === 'weak' ? 'weak' : 'accurate';
        }
        setMyFeedback(mine);
        setFeedbackStats(json.stats && typeof json.stats === 'object' ? json.stats : {});
        setFeedbackScope(
          json.scope && typeof json.scope === 'object'
            ? {
                windowDays: Number(json.scope.windowDays) || null,
                role: json.scope.role ? String(json.scope.role) : null,
              }
            : { windowDays: null, role: null }
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [article.id, feedbackWindow, feedbackRole, feedbackRefresh]);

  const submitNodeFeedback = async (verdict: 'accurate' | 'weak') => {
    if (!selectedNode || feedbackPending) return;
    setFeedbackPending(selectedNode.id);
    setFeedbackError('');
    try {
      const response = await apiFetch('/api/causal-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        authPrompt: true,
        body: JSON.stringify({
          articleId: article.id,
          nodeId: selectedNode.id,
          nodeLabel: selectedNode.label,
          verdict,
        }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) {
        setFeedbackError(String(json?.message || json?.error || '反馈提交失败'));
        return;
      }
      setMyFeedback((prev) => ({ ...prev, [selectedNode.id]: verdict }));
      if (json?.stats && typeof json.stats === 'object') setFeedbackStats(json.stats);
      // 有统计口径过滤时，POST 返回的是全量口径，需重新拉取当前口径
      if (feedbackWindow > 0 || feedbackRole !== 'all') setFeedbackRefresh((value) => value + 1);
    } catch {
      setFeedbackError('网络异常，反馈未提交');
    } finally {
      setFeedbackPending(null);
    }
  };

  // 当前口径下的反馈总次数，用于界面标注统计范围
  const feedbackTotal = Object.values(feedbackStats).reduce(
    (sum, item) => sum + (item?.accurate || 0) + (item?.weak || 0),
    0
  );

  // 监听容器宽度自适应
  useEffect(() => {
    if (!containerRef.current) return;
    const updateSize = () => {
      if (containerRef.current) {
        const w = containerRef.current.clientWidth || 960;
        setGraphDimensions({ width: w, height: Math.max(520, Math.min(680, w * 0.58)) });
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  // 1. 构建因果网络：优先使用模型显式返回的 causalGraph；旧数据从 stages 派生，但绝不编造空话节点
  const { rawNodes, rawLinks, graphMode, qualityFailed, qualityIssues } = useMemo(() => {
    const nodes: ButterflyNode[] = [];
    const links: ButterflyLink[] = [];
    const nodeIds = new Set<string>();
    const linkKeys = new Set<string>();

    const pushNode = (node: ButterflyNode) => {
      if (nodeIds.has(node.id)) return;
      nodeIds.add(node.id);
      nodes.push(node);
    };
    const pushLink = (
      source: string,
      target: string,
      label: string,
      dashed = false,
      weight = 1.4
    ) => {
      if (!source || !target || source === target || !nodeIds.has(source) || !nodeIds.has(target)) return;
      const key = `${source}->${target}`;
      if (linkKeys.has(key)) return;
      linkKeys.add(key);
      links.push({ source, target, label, dashed, weight });
    };

    const qualityFailed = article.rippleEffect?.causalGraphQuality?.passed === false;
    const qualityIssues = article.rippleEffect?.causalGraphQuality?.issues || [];
    const explicit = article.rippleEffect?.causalGraph;
    const explicitValid = Boolean(
      !qualityFailed &&
        explicit &&
        Array.isArray(explicit.nodes) &&
        explicit.nodes.length >= 3 &&
        explicit.nodes.some((n) => n.tier === 'root')
    );

    let rootId = 'nod-root';

    if (explicitValid && explicit) {
      const idMap = new Map<string, string>();
      for (const raw of explicit.nodes) {
        const style = TIER_META[raw.tier] || TIER_META.ripple1;
        const id = `cg-${raw.id}`;
        idMap.set(raw.id, id);
        if (raw.tier === 'root') rootId = id;
        pushNode({
          id,
          label: clipLabel(raw.label || (raw.tier === 'root' ? article.title : '未命名节点')),
          type: raw.tier,
          tierLabel: `${style.tierLabel} ${raw.timeWindow ? `· ${raw.timeWindow}` : ''}`.trim(),
          timeWindow: raw.timeWindow || style.defaultWindow,
          confidence: typeof raw.confidence === 'number' ? raw.confidence : undefined,
          description: cleanDisplayText(
            raw.description ||
              (raw.tier === 'root'
                ? article.oneSentenceVerdict || article.summary || article.subtitle || article.title
                : ''),
            240
          ),
          category: style.category,
          sectors: raw.sectors,
          factIds: raw.factIds,
          evidenceQuote: raw.evidenceQuote,
          evidenceVerified: raw.evidenceVerified,
          ...(raw.tier === 'root' ? { matchedArticle: article } : {}),
          radius: style.radius,
          color: style.color,
          borderColor: style.borderColor,
          iconSymbol: style.iconSymbol,
        });
      }

      // links 与 parentIds 都可能出现，两种都接受
      const seen = new Set<string>();
      const addEdge = (sourceRaw: string, targetRaw: string, label: string) => {
        const source = idMap.get(sourceRaw);
        const target = idMap.get(targetRaw);
        if (!source || !target) return;
        const key = `${source}->${target}`;
        if (seen.has(key)) return;
        seen.add(key);
        pushLink(source, target, label || '级联', false, 1.6);
      };
      for (const raw of explicit.links || []) addEdge(raw.source, raw.target, raw.label || '级联');
      for (const raw of explicit.nodes) {
        for (const parentId of raw.parentIds || []) addEdge(parentId, raw.id, '级联');
      }
    } else {
      // —— 旧数据派生：只使用真实存在的字段，缺什么就少画什么 ——
      const rootNode: ButterflyNode = {
        id: rootId,
        label: clipLabel(article.title, 26),
        type: 'root',
        tierLabel: TIER_META.root.tierLabel,
        timeWindow: TIER_META.root.defaultWindow,
        description: cleanDisplayText(
          article.dehydratedItems?.keyAction ||
            article.oneSentenceVerdict ||
            article.summary ||
            article.subtitle ||
            article.title,
          240
        ),
        category: article.category || TIER_META.root.category,
        matchedArticle: article,
        radius: TIER_META.root.radius,
        color: TIER_META.root.color,
        borderColor: TIER_META.root.borderColor,
        iconSymbol: TIER_META.root.iconSymbol,
      };
      pushNode(rootNode);

      const whyText = article.sevenElements?.why || article.coreLogic?.essence;
      if (whyText) {
        const causeId = 'nod-cause';
        pushNode({
          id: causeId,
          label: clipLabel(whyText, 24),
          type: 'cause',
          tierLabel: TIER_META.cause.tierLabel,
          timeWindow: TIER_META.cause.defaultWindow,
          description: whyText,
          category: TIER_META.cause.category,
          radius: TIER_META.cause.radius,
          color: TIER_META.cause.color,
          borderColor: TIER_META.cause.borderColor,
          iconSymbol: TIER_META.cause.iconSymbol,
        });
        pushLink(causeId, rootId, '驱动触发', false, 2);
      }

      const stages = qualityFailed ? [] : article.rippleEffect?.stages || [];
      const stageItems = (key: string): string[] => {
        const stage = stages.find((s) => String(s?.stage || '').includes(key));
        return (stage?.items || []).map((item) => String(item || '').trim()).filter(Boolean).slice(0, 4);
      };
      const r1 = stageItems('一阶');
      const r2 = stageItems('二阶');
      const r3 = stageItems('三阶');

      const addStageNodes = (
        items: string[],
        type: 'ripple1' | 'ripple2' | 'ripple3',
        idPrefix: string,
        parentOf: (index: number) => string
      ) => {
        const style = TIER_META[type];
        const stageFacts = article.rippleEffect?.factTable || [];
        const evidenceFor = (text: string) => {
          const needle = text.slice(0, 10);
          const fact = stageFacts.find(
            (item) =>
              (item.action && item.action.includes(needle)) ||
              (item.impact && item.impact.includes(needle)) ||
              (item.action && text.includes(item.action.slice(0, 8)))
          );
          if (!fact?.evidenceQuote) return {};
          return {
            factIds: [fact.id],
            evidenceQuote: fact.evidenceQuote,
            evidenceVerified: Boolean(fact.quoteVerified),
          };
        };
        items.forEach((item, index) => {
          const id = `${idPrefix}-${index}`;
          const parentId = parentOf(index);
          if (!nodeIds.has(parentId)) return;
          pushNode({
            id,
            label: clipLabel(item, 24),
            type,
            tierLabel: style.tierLabel,
            timeWindow: style.defaultWindow,
            description: item,
            category: style.category,
            radius: style.radius,
            color: style.color,
            borderColor: style.borderColor,
            iconSymbol: style.iconSymbol,
            ...evidenceFor(item),
          });
          pushLink(parentId, id, type === 'ripple1' ? '一阶波及' : type === 'ripple2' ? '级联衍生' : '长效余波', false, type === 'ripple1' ? 1.8 : 1.4);
        });
      };

      addStageNodes(r1, 'ripple1', 'nod-r1', () => rootId);
      addStageNodes(r2, 'ripple2', 'nod-r2', (index) => (r1.length ? `nod-r1-${index % r1.length}` : rootId));
      addStageNodes(r3, 'ripple3', 'nod-r3', (index) => (r2.length ? `nod-r2-${index % r2.length}` : r1.length ? `nod-r1-${index % r1.length}` : rootId));

      // —— 无 AI 深读时：用文章已有的脱水要点生成“事件结构图”。
      // 只表达文中已经陈述的“变化/影响”，不冒充一阶/二阶/三阶因果推演。
      const hasRipple = r1.length + r2.length + r3.length > 0;
      if (!hasRipple) {
        const addStructuralNodes = (
          items: string[],
          type: 'structure' | 'impact',
          idPrefix: string,
          linkLabel: string
        ) => {
          const style = TIER_META[type];
          items.slice(0, 5).forEach((item, index) => {
            const id = `${idPrefix}-${index}`;
            pushNode({
              id,
              label: clipLabel(item, 24),
              type,
              tierLabel: style.tierLabel,
              timeWindow: style.defaultWindow,
              description: item,
              category: style.category,
              radius: style.radius,
              color: style.color,
              borderColor: style.borderColor,
              iconSymbol: style.iconSymbol,
            });
            pushLink(rootId, id, linkLabel, true, 1.1);
          });
        };
        addStructuralNodes(
          Array.isArray(article.dehydratedItems?.coreShifts) ? article.dehydratedItems.coreShifts : [],
          'structure',
          'nod-structure',
          '文中变化'
        );
        addStructuralNodes(
          Array.isArray(article.dehydratedItems?.impactHighlights) ? article.dehydratedItems.impactHighlights : [],
          'impact',
          'nod-impact',
          '文中影响'
        );
      }
    }

    // —— 认知实体（真实存在于文章字段中才画）——
    const entities = (article.entityMentions || []).slice(0, 4);
    const tags = (article.tags || []).slice(0, 3);
    const entityTerms = Array.from(
      new Set([...entities.map((e) => e.name), ...tags].filter(Boolean))
    ).slice(0, 5);
    entityTerms.forEach((term, index) => {
      const id = `nod-entity-${index}`;
      const style = TIER_META.entity;
      pushNode({
        id,
        label: clipLabel(term, 18),
        type: 'entity',
        tierLabel: style.tierLabel,
        timeWindow: style.defaultWindow,
        description: `本文关联实体：${term}。点击可调阅概念释义。`,
        category: style.category,
        term,
        radius: style.radius,
        color: style.color,
        borderColor: style.borderColor,
        iconSymbol: style.iconSymbol,
      });
      pushLink(rootId, id, '包含实体', true, 1.0);
    });

    // —— 关联外部新闻（仅画文章明确列出的 relatedNews）——
    const relatedList = article.relatedNews || [];
    const pool = contextArticles.filter((candidate) => candidate.id !== article.id);
    const firstRipple = nodes.find((n) => n.type === 'ripple1');
    relatedList.slice(0, 4).forEach((rel, index) => {
      const id = `nod-rel-${index}`;
      const style = TIER_META.related_news;
      const matched =
        pool.find((cand) => cand.title.includes(rel.title) || rel.title.includes(cand.title)) ||
        undefined;
      pushNode({
        id,
        label: clipLabel(rel.title, 20),
        type: 'related_news',
        tierLabel: style.tierLabel,
        timeWindow: style.defaultWindow,
        description: `《${rel.title}》— 关联原因：${rel.why || '涉及相同产业链或宏观政策背景'}。`,
        category: style.category,
        matchedArticle: matched || ({ id: `ext-${index}`, title: rel.title, sourceName: rel.media } as NewsArticle),
        radius: style.radius,
        color: style.color,
        borderColor: style.borderColor,
        iconSymbol: style.iconSymbol,
      });
      pushLink(firstRipple?.id || rootId, id, '跨事件勾连', true, 1.1);
    });

    const cascadeCount = nodes.filter(
      (n) => n.type === 'ripple1' || n.type === 'ripple2' || n.type === 'ripple3'
    ).length;
    const structureCount = nodes.filter((n) => n.type === 'structure' || n.type === 'impact').length;
    const graphMode: 'causal' | 'structure' | 'empty' =
      cascadeCount > 0 ? 'causal' : structureCount > 0 ? 'structure' : 'empty';

    return { rawNodes: nodes, rawLinks: links, graphMode, qualityFailed, qualityIssues };
  }, [article, contextArticles]);

  // 根据 Filter 与 SearchTerm 过滤节点
  const { filteredNodes, filteredLinks } = useMemo(() => {
    let nodes = rawNodes;
    if (activeFilter !== 'all') {
      nodes = nodes.filter((n) => n.type === 'root' || n.type === activeFilter);
    }

    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      nodes = nodes.filter(
        (n) =>
          n.type === 'root' ||
          n.label.toLowerCase().includes(q) ||
          n.description.toLowerCase().includes(q) ||
          (n.term && n.term.toLowerCase().includes(q))
      );
    }

    const nodeIds = new Set(nodes.map((n) => n.id));
    const links = rawLinks.filter((l) => {
      const sId = typeof l.source === 'string' ? l.source : l.source.id;
      const tId = typeof l.target === 'string' ? l.target : l.target.id;
      return nodeIds.has(sId) && nodeIds.has(tId);
    });

    return { filteredNodes: nodes, filteredLinks: links };
  }, [rawNodes, rawLinks, activeFilter, searchTerm]);

  // 选中节点的上下游与到根因的推演链（仅用于情报抽屉）
  const nodeContext = useMemo(() => {
    if (!selectedNode) return null;
    const idOf = (v: string | ButterflyNode) => (typeof v === 'string' ? v : v.id);
    const byId = new Map(rawNodes.map((n) => [n.id, n]));
    const parents = rawLinks
      .filter((l) => idOf(l.target) === selectedNode.id)
      .map((l) => byId.get(idOf(l.source)))
      .filter((n): n is ButterflyNode => Boolean(n));
    const children = rawLinks
      .filter((l) => idOf(l.source) === selectedNode.id)
      .map((l) => byId.get(idOf(l.target)))
      .filter((n): n is ButterflyNode => Boolean(n));

    // BFS：从根节点或根因出发，找到到达当前节点的最短路径
    const starts = rawNodes.filter((n) => n.type === 'root' || n.type === 'cause').map((n) => n.id);
    const adjacency = new Map<string, string[]>();
    for (const l of rawLinks) {
      const s = idOf(l.source);
      const t = idOf(l.target);
      adjacency.set(s, [...(adjacency.get(s) || []), t]);
      adjacency.set(t, [...(adjacency.get(t) || []), s]);
    }
    let path: string[] = [];
    const queue: Array<{ id: string; path: string[] }> = starts.map((id) => ({ id, path: [id] }));
    const visited = new Set<string>(starts);
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current.id === selectedNode.id) {
        path = current.path;
        break;
      }
      for (const next of adjacency.get(current.id) || []) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push({ id: next, path: [...current.path, next] });
      }
    }
    if (path.length === 0) path = [selectedNode.id];

    return {
      parents,
      children,
      chain: path
        .map((id) => byId.get(id))
        .filter((n): n is ButterflyNode => Boolean(n))
        .map((n) => n.label),
    };
  }, [selectedNode, rawNodes, rawLinks]);

  // 始发种子事件（E₀）的结构化情报卡：事实提纯 + 始发动能 + 下游激活
  const seedCard = useMemo(() => {
    if (!selectedNode || selectedNode.type !== 'root') return null;
    const facts = (article.rippleEffect?.factTable || [])
      .filter((fact) => fact.subject && fact.action)
      .slice(0, 3)
      .map((fact) => ({
        subject: fact.subject,
        action: fact.action,
        object: fact.object || '',
        impact: fact.impact || '',
      }));
    const drivers = (article.coreLogic?.points || [])
      .map((point) => String(point || '').trim())
      .filter(Boolean)
      .slice(0, 3);
    if (drivers.length === 0 && article.sevenElements?.why) {
      drivers.push(String(article.sevenElements.why));
    }
    const downstream = rawLinks
      .filter((link) => linkId(link.source) === selectedNode.id)
      .map((link) => rawNodes.find((node) => node.id === linkId(link.target)))
      .filter((node): node is ButterflyNode => Boolean(node) && node!.type === 'ripple1')
      .slice(0, 3);

    const profile = mediaProfile(article.sourceName, article.sourceUrl);
    const text = `${article.title || ''} ${article.summary || ''}`;
    const rumor =
      /消息称|据悉|据传|传闻|爆料|知情人士|接近.{0,6}人士|未官宣|据报道|reportedly|allegedly|rumou?r/i.test(
        text
      );
    const sourceUrl = externalHttpUrl(article.sourceUrl);
    const triggerTime = article.publishedAt || article.sourceDate || article.date || '';
    const coordinate = [article.category, article.impactScope].filter(Boolean).join(' / ') || '未分类';

    return { facts, drivers, downstream, profile, rumor, sourceUrl, triggerTime, coordinate };
  }, [selectedNode, article, rawLinks, rawNodes]);

  const reliability = !seedCard
    ? null
    : seedCard.rumor
      ? { label: '传闻验证中（未官宣）', cls: 'border-amber-300 bg-amber-50 text-amber-900' }
      : seedCard.profile?.tier === 'A'
        ? { label: `A 级 · ${seedCard.profile.displayName}`, cls: 'border-emerald-300 bg-emerald-50 text-emerald-900' }
        : seedCard.profile?.tier === 'B'
          ? { label: `B 级 · ${seedCard.profile.displayName}`, cls: 'border-sky-300 bg-sky-50 text-sky-900' }
          : seedCard.profile?.tier === 'C'
            ? { label: `C 级 · ${seedCard.profile.displayName}`, cls: 'border-stone-300 bg-stone-50 text-stone-700' }
            : { label: '信源未收录', cls: 'border-stone-300 bg-stone-50 text-stone-600' };

  const copyCard = async () => {
    if (!selectedNode) return;
    const lines: string[] = [];
    lines.push(`【${selectedNode.tierLabel}】${selectedNode.label}`);
    lines.push(`时间窗：${selectedNode.timeWindow || '未标注'}`);
    if (seedCard) {
      lines.push(`事件坐标：${seedCard.coordinate}`);
      lines.push(`触发时间：${seedCard.triggerTime || '未标注'}`);
      lines.push(`信源可靠度：${reliability?.label || '未标注'}`);
      if (seedCard.facts.length > 0) {
        lines.push('核心事实要素：');
        seedCard.facts.forEach((fact, index) => {
          lines.push(
            `${index + 1}. ${fact.subject}：${fact.action}${fact.object ? `（${fact.object}）` : ''}${fact.impact ? `；影响：${fact.impact}` : ''}`
          );
        });
      }
      if (seedCard.drivers.length > 0) {
        lines.push('事件驱动基因：');
        seedCard.drivers.forEach((driver, index) => lines.push(`${index + 1}. ${driver}`));
      }
      if (seedCard.downstream.length > 0) {
        lines.push('拓扑辐射动能：');
        seedCard.downstream.forEach((node, index) => lines.push(`${index + 1}. ${node.label}`));
      }
    } else {
      lines.push(`传导机制：${cleanDisplayText(selectedNode.description, 400)}`);
      if (selectedNode.evidenceQuote) {
        lines.push(`原文依据：${selectedNode.evidenceQuote}`);
      }
    }
    if (seedCard?.sourceUrl) lines.push(`原文：${seedCard.sourceUrl}`);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  // 2. 使用 D3 渲染力导向图 (D3 Simulation & SVG Rendering)
  useEffect(() => {
    if (!svgRef.current) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove(); // 清除上一轮 DOM

    const { width, height } = graphDimensions;

    // 创建主 Group 支持 Zoom / Pan
    const g = svg.append('g').attr('class', 'butterfly-graph-content');

    // 配置 Zoom 行为
    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.3, 3])
      .on('zoom', (event) => {
        g.attr('transform', event.transform);
      });

    zoomBehaviorRef.current = zoom;
    svg.call(zoom);

    // 箭头标记定义：每个层级一个同色箭头，避免“蓝线配红箭头”的错配
    const defs = svg.append('defs');
    (Object.keys(TIER_META) as Array<ButterflyNode['type']>).forEach((type) => {
      defs
        .append('marker')
        .attr('id', `arrow-${type}`)
        .attr('viewBox', '0 -5 10 10')
        .attr('refX', 24)
        .attr('refY', 0)
        .attr('markerWidth', 6)
        .attr('markerHeight', 6)
        .attr('orient', 'auto')
        .append('path')
        .attr('d', 'M0,-5L10,0L0,5')
        .attr('fill', TIER_META[type].color);
    });

    // 节点副本浅拷贝深克隆，供 Simulation 使用
    const simNodes: ButterflyNode[] = filteredNodes.map((n) => ({ ...n }));
    const simLinks: ButterflyLink[] = filteredLinks.map((l) => ({
      source: typeof l.source === 'string' ? l.source : l.source.id,
      target: typeof l.target === 'string' ? l.target : l.target.id,
      label: l.label,
      dashed: l.dashed,
      weight: l.weight,
    }));

    // 初始化节点位置（以 Root 为中心按层级分布）
    simNodes.forEach((node) => {
      if (node.type === 'root') {
        node.fx = width / 2;
        node.fy = height / 2;
      }
    });

    // 创建 D3 力导向引擎
    const simulation = d3
      .forceSimulation<ButterflyNode>(simNodes)
      .force(
        'link',
        d3
          .forceLink<ButterflyNode, ButterflyLink>(simLinks)
          .id((d) => d.id)
          .distance((d) => {
            if (d.weight) return 130 / d.weight;
            return 110;
          })
      )
      .force('charge', d3.forceManyBody().strength(-380))
      .force('collide', d3.forceCollide<ButterflyNode>().radius((d) => d.radius + 18))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('radial', d3.forceRadial<ButterflyNode>((d) => {
        if (d.type === 'root') return 0;
        if (d.type === 'cause') return 80;
        if (d.type === 'ripple1') return 150;
        if (d.type === 'ripple2') return 220;
        if (d.type === 'ripple3') return 285;
        if (d.type === 'structure') return 175;
        if (d.type === 'impact') return 230;
        return 175;
      }, width / 2, height / 2).strength(0.4));

    // 1. 绘制连接线 (Links)
    const linkGroup = g.append('g').attr('class', 'links');
    const link = linkGroup
      .selectAll<SVGLineElement, ButterflyLink>('line')
      .data(simLinks)
      .enter()
      .append('line')
      .attr('stroke', (d) => {
        const targetNode = simNodes.find((n) => n.id === (typeof d.target === 'object' ? d.target.id : d.target));
        return targetNode?.color || '#94a3b8';
      })
      .attr('stroke-opacity', 0.6)
      .attr('stroke-width', (d) => (d.weight ? d.weight * 1.4 : 1.5))
      .attr('stroke-dasharray', (d) => (d.dashed ? '4,4' : 'none'))
      .attr('marker-end', (d) => {
        const targetNode = simNodes.find((n) => n.id === (typeof d.target === 'object' ? d.target.id : d.target));
        return `url(#arrow-${targetNode?.type || 'related_news'})`;
      });

    // 2. 绘制连接线上的文字标签 (Link Labels)
    const linkLabelGroup = g.append('g').attr('class', 'link-labels');
    const linkText = linkLabelGroup
      .selectAll<SVGTextElement, ButterflyLink>('text')
      .data(simLinks)
      .enter()
      .append('text')
      .text((d) => d.label)
      .attr('font-size', '9px')
      .attr('font-family', 'sans-serif')
      .attr('fill', '#64748b')
      .attr('text-anchor', 'middle')
      .attr('dy', -4);

    // 3. 绘制节点容器 Group (Node Group)
    const nodeGroup = g.append('g').attr('class', 'nodes');
    const node = nodeGroup
      .selectAll<SVGGElement, ButterflyNode>('g')
      .data(simNodes)
      .enter()
      .append('g')
      .attr('class', 'butterfly-node-item')
      .style('cursor', 'pointer')
      .call(
        d3
          .drag<SVGGElement, ButterflyNode>()
          .on('start', (event, d) => {
            if (!event.active && isPhysicsActive) simulation.alphaTarget(0.3).restart();
            d.fx = d.x;
            d.fy = d.y;
          })
          .on('drag', (event, d) => {
            d.fx = event.x;
            d.fy = event.y;
          })
          .on('end', (event, d) => {
            if (!event.active && isPhysicsActive) simulation.alphaTarget(0);
            if (d.type !== 'root') {
              d.fx = null;
              d.fy = null;
            }
          })
      )
      .on('click', (_event, d) => {
        const orig = rawNodes.find((n) => n.id === d.id);
        if (orig) setSelectedNode(orig);
      });

    // Root 节点外发光波纹环
    node
      .filter((d) => d.type === 'root')
      .append('circle')
      .attr('r', (d) => d.radius + 12)
      .attr('fill', 'none')
      .attr('stroke', TIER_META.root.color)
      .attr('stroke-width', 2)
      .attr('stroke-opacity', 0.45);

    // 节点圆圈
    node
      .append('circle')
      .attr('r', (d) => d.radius)
      .attr('fill', (d) => d.color)
      .attr('stroke', (d) => d.borderColor)
      .attr('stroke-width', (d) => (d.type === 'root' ? 3 : 2));

    // 节点中心符号
    node
      .append('text')
      .text((d) => d.iconSymbol || '•')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'central')
      .attr('font-size', (d) => (d.type === 'root' ? '18px' : '12px'))
      .attr('pointer-events', 'none');

    // 节点标题：最多两行，避免超长标签被硬截断
    const labelText = node
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('font-size', (d) => (d.type === 'root' ? '12px' : '10px'))
      .attr('font-weight', (d) => (d.type === 'root' ? '800' : '600'))
      .attr('fill', '#1e293b')
      .attr('pointer-events', 'none');
    labelText.each(function (d) {
      const lines = wrapLabel(d.label, d.type === 'root' ? 10 : 12);
      lines.forEach((line, index) => {
        d3.select(this)
          .append('tspan')
          .attr('x', 0)
          .attr('dy', index === 0 ? d.radius + 14 : 12)
          .text(line);
      });
    });

    // 节点上方的时间窗
    node
      .append('text')
      .text((d) => d.timeWindow || '')
      .attr('text-anchor', 'middle')
      .attr('dy', (d) => -d.radius - 6)
      .attr('font-size', '8px')
      .attr('font-family', 'monospace')
      .attr('fill', '#64748b')
      .attr('pointer-events', 'none');

    // Simulation Tick 帧驱动更新
    simulation.on('tick', () => {
      link
        .attr('x1', (d) => (d.source as ButterflyNode).x || 0)
        .attr('y1', (d) => (d.source as ButterflyNode).y || 0)
        .attr('x2', (d) => (d.target as ButterflyNode).x || 0)
        .attr('y2', (d) => (d.target as ButterflyNode).y || 0);

      linkText
        .attr('x', (d) => (((d.source as ButterflyNode).x || 0) + ((d.target as ButterflyNode).x || 0)) / 2)
        .attr('y', (d) => (((d.source as ButterflyNode).y || 0) + ((d.target as ButterflyNode).y || 0)) / 2);

      node.attr('transform', (d) => `translate(${d.x || 0},${d.y || 0})`);
    });

    if (!isPhysicsActive) {
      simulation.stop();
    }

    return () => {
      simulation.stop();
    };
  }, [filteredNodes, filteredLinks, graphDimensions, isPhysicsActive, rawNodes]);

  // 选中节点高亮环：独立 effect，避免每次点选都重置力导向布局
  useEffect(() => {
    if (!svgRef.current) return;
    const svg = d3.select(svgRef.current);
    svg.selectAll('.selection-ring').remove();
    if (!selectedNode) return;
    svg
      .selectAll<SVGGElement, ButterflyNode>('.butterfly-node-item')
      .filter((d) => d?.id === selectedNode.id)
      .append('circle')
      .attr('class', 'selection-ring')
      .attr('r', (d) => d.radius + 7)
      .attr('fill', 'none')
      .attr('stroke', '#0f172a')
      .attr('stroke-width', 2)
      .attr('stroke-dasharray', '3,3')
      .attr('pointer-events', 'none');
  }, [selectedNode, filteredNodes]);

  // 重置画布 Viewport
  const handleResetZoom = () => {
    if (svgRef.current && zoomBehaviorRef.current) {
      d3.select(svgRef.current)
        .transition()
        .duration(500)
        .call(zoomBehaviorRef.current.transform, d3.zoomIdentity);
    }
  };

  const handleZoomIn = () => {
    if (svgRef.current && zoomBehaviorRef.current) {
      d3.select(svgRef.current).transition().duration(300).call(zoomBehaviorRef.current.scaleBy, 1.3);
    }
  };

  const handleZoomOut = () => {
    if (svgRef.current && zoomBehaviorRef.current) {
      d3.select(svgRef.current).transition().duration(300).call(zoomBehaviorRef.current.scaleBy, 0.7);
    }
  };

  return (
    <div className="bg-white border-2 border-stone-800 rounded-2xl p-4 sm:p-6 space-y-5 shadow-xs font-sans">
      {/* 1. Header & Title Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-stone-200 pb-4">
        <div className="space-y-1">
          <div className="flex items-center space-x-2">
            <span className="p-1.5 bg-amber-500 text-stone-950 rounded-lg shadow-2xs">
              <GitMerge className="w-5 h-5 stroke-[2.5]" />
            </span>
            <h3 className="text-lg sm:text-xl font-serif font-black text-stone-950 tracking-tight flex items-center gap-2">
              <span>{graphMode === 'structure' ? '事件结构关联网' : '蝴蝶效应级联认知关联网'}</span>
              <span
                className={`text-xs font-mono font-bold px-2 py-0.5 rounded-full border ${
                  graphMode === 'structure'
                    ? 'bg-teal-50 text-teal-900 border-teal-300'
                    : 'bg-amber-100 text-amber-900 border-amber-300'
                }`}
              >
                {graphMode === 'structure' ? '非因果 · 结构视图' : 'D3.js 动态交互拓扑'}
              </span>
            </h3>
          </div>
          <p className="text-xs text-stone-600 leading-relaxed font-serif max-w-2xl">
            {graphMode === 'structure'
              ? renderInlineRich(
                  '本篇尚未完成 AI 深度解读。以下节点仅根据文中已陈述的**核心变化**与**影响面**构建，**不是因果推演**；点击节点可查看原文依据。生成深度因果推演后将自动切换为多阶因果图。'
                )
              : renderInlineRich(
                  '以本篇新闻为始发事件 $E_0$，沿**根因 → 一阶 → 二阶 → 三阶**展开分叉推演。点击任意节点可查看该节点的传导机制、上下游链路与置信度；节点内容要求落到具体主体与动作，不使用空泛套话。'
                )}
          </p>
        </div>

        {/* 交互统计徽章 */}
        <div className="flex items-center space-x-2 shrink-0">
          <div className="text-right text-[11px] font-mono bg-stone-50 border border-stone-200 px-3 py-1.5 rounded-xl">
            <div className="text-stone-500">拓扑规模</div>
            <div className="font-bold text-stone-900 text-sm">
              {graphMode === 'causal'
                ? `${filteredNodes.length} 个节点 / ${filteredLinks.length} 条因果边`
                : graphMode === 'structure'
                  ? `${filteredNodes.length} 个节点 / ${filteredLinks.length} 条结构关联`
                  : '暂无可用数据'}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Control Toolbar & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-stone-50 p-3 rounded-xl border border-stone-200 text-xs">
        {rawNodes.length >= 6 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-serif font-bold text-stone-700 mr-1 flex items-center gap-1">
              <TrendingUp className="w-3.5 h-3.5 text-stone-500" />
              <span>级联筛选:</span>
            </span>
            {(graphMode === 'causal'
              ? [
                  { id: 'all', label: '全部节点', icon: '🌐' },
                  { id: 'cause', label: '始发根因', icon: '⚡' },
                  { id: 'ripple1', label: '一阶 (1-3月)', icon: '🌊' },
                  { id: 'ripple2', label: '二阶 (3-12月)', icon: '⚙️' },
                  { id: 'ripple3', label: '三阶 (1-3年)', icon: '🌲' },
                  { id: 'entity', label: '认知实体', icon: '💡' },
                  { id: 'related_news', label: '关联新闻', icon: '📰' },
                ]
              : [
                  { id: 'all', label: '全部节点', icon: '🌐' },
                  { id: 'structure', label: '核心变化', icon: '🧩' },
                  { id: 'impact', label: '影响面', icon: '🎯' },
                  { id: 'entity', label: '关联实体', icon: '💡' },
                  { id: 'related_news', label: '关联新闻', icon: '📰' },
                ]
            ).map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveFilter(item.id as FilterType)}
                className={`px-2.5 py-1 rounded-lg font-serif font-bold transition-all cursor-pointer flex items-center space-x-1 ${
                  activeFilter === item.id
                    ? 'bg-stone-900 text-white shadow-xs'
                    : 'bg-white text-stone-600 border border-stone-200 hover:border-stone-400'
                }`}
              >
                <span>{item.icon}</span>
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        ) : (
          <span className="text-[11px] text-stone-500 font-sans">
            当前推演节点较少（{rawNodes.length} 个），暂不提供层级筛选；完成深度解读后自动补全因果链。
          </span>
        )}

        {/* Search & Canvas Zoom Controls */}
        <div className="flex items-center space-x-2 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-2" />
            <input
              type="text"
              placeholder="搜索节点关键词…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-8 pr-3 py-1 bg-white border border-stone-300 rounded-lg text-xs focus:outline-none focus:border-stone-900 w-36 sm:w-44"
            />
          </div>

          <div className="flex items-center bg-white border border-stone-300 rounded-lg p-0.5 shadow-2xs">
            <button
              onClick={handleZoomIn}
              className="p-1 text-stone-600 hover:text-stone-950 hover:bg-stone-100 rounded cursor-pointer"
              title="放大图谱"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              onClick={handleZoomOut}
              className="p-1 text-stone-600 hover:text-stone-950 hover:bg-stone-100 rounded cursor-pointer"
              title="缩小图谱"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              onClick={handleResetZoom}
              className="p-1 text-stone-600 hover:text-stone-950 hover:bg-stone-100 rounded cursor-pointer"
              title="复位视角"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* 3. D3 SVG Canvas Area */}
      <div
        ref={containerRef}
        className="relative w-full border-2 border-stone-900 rounded-2xl bg-[#FAF8F5] overflow-hidden shadow-inner min-h-[460px]"
      >
        <svg
          ref={svgRef}
          width={graphDimensions.width}
          height={graphDimensions.height}
          className="w-full h-full cursor-grab active:cursor-grabbing"
        />

        {/* 结构图 / 无数据时的诚实说明：绝不把“事实结构”冒充“因果推演” */}
        {(graphMode === 'empty' || graphMode === 'structure') && (
          <div className="absolute bottom-4 left-1/2 z-10 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 pointer-events-auto">
            <div
              className={`rounded-xl border-2 border-dashed px-4 py-3 text-center space-y-1.5 shadow-md bg-white/95 ${
                graphMode === 'structure' ? 'border-teal-300' : 'border-stone-300'
              }`}
            >
              <div className="font-serif font-black text-stone-900 text-sm">
                {graphMode === 'structure' ? '当前为事件结构图 · 非因果推演' : '尚无级联推演数据'}
              </div>
              <p className="text-[11px] text-stone-600 leading-relaxed">
                {graphMode === 'structure'
                  ? '节点仅来自文中已陈述的核心变化与影响面，不代表一阶/二阶/三阶因果。生成深度因果推演后将自动切换。'
                  : '该文章还没有完成深度解读，或模型未返回可用的因果图谱。系统不会用“供给侧变动”“成本传导”这类模板空话填充节点。'}
              </p>
              {qualityFailed && (
                <p className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-1.5 leading-relaxed">
                  上一次 AI 推演未通过质量检查
                  {qualityIssues.length > 0 ? `：${qualityIssues.slice(0, 2).join('；')}` : ''}
                  。不合格图谱已隐藏，可重新生成。
                </p>
              )}
              {onRequestDeepAnalysis && (
                <button
                  type="button"
                  onClick={onRequestDeepAnalysis}
                  disabled={deepAnalysisLoading}
                  className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-serif font-bold text-white hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {deepAnalysisLoading ? '正在生成因果推演…' : '生成深度因果推演'}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Floating Legend Overlay */}
        <div className="absolute top-3 left-3 bg-white/90 backdrop-blur-md border border-stone-200 p-2.5 rounded-xl shadow-md text-[10px] space-y-1 font-serif hidden sm:block pointer-events-none z-10">
          <div className="font-bold text-stone-900 border-b border-stone-100 pb-1 mb-1 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-amber-500" />
            <span>{graphMode === 'structure' ? '事件结构图例（事实层）' : '因果层级图例（时间递进）'}</span>
          </div>
          {(graphMode === 'structure' ? STRUCTURE_LEGEND_ITEMS : CAUSAL_LEGEND_ITEMS).map((item) => (
            <div key={item.type} className="flex items-center space-x-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full ring-1 ring-black/10"
                style={{ backgroundColor: TIER_META[item.type].color }}
              />
              <span>{item.label}</span>
            </div>
          ))}
        </div>

        {/* Physics Toggle Overlay */}
        <div className="absolute bottom-3 right-3 bg-white/90 backdrop-blur-md border border-stone-200 px-2.5 py-1 rounded-lg shadow-sm text-[10px] font-mono flex items-center space-x-2 z-10">
          <button
            onClick={() => setIsPhysicsActive(!isPhysicsActive)}
            className="text-stone-700 hover:text-stone-950 font-bold cursor-pointer flex items-center space-x-1"
          >
            <Zap className={`w-3 h-3 ${isPhysicsActive ? 'animate-pulse text-emerald-600' : 'text-stone-400'}`} />
            <span>{isPhysicsActive ? '引力学模拟已激活' : '已固定布局'}</span>
          </button>
        </div>

        {/* 4. 节点情报抽屉：点击节点在右侧滑出，不挤占画布布局 */}
        {selectedNode && (
          <div className="absolute inset-y-0 right-0 z-20 w-full sm:w-[370px] bg-white/95 backdrop-blur-md border-l-2 border-stone-900 shadow-2xl overflow-y-auto animate-fadeIn">
            <div className="sticky top-0 bg-white/95 backdrop-blur-md border-b border-stone-200 px-4 py-3 flex items-start justify-between gap-2">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10"
                    style={{ backgroundColor: selectedNode.color }}
                  />
                  <span className="text-[10px] font-mono font-bold bg-stone-100 text-stone-800 px-2 py-0.5 rounded border border-stone-200">
                    {selectedNode.tierLabel}
                  </span>
                  {selectedNode.type !== 'root' && selectedNode.confidence !== undefined && selectedNode.confidence > 0 && (
                    <span className="text-[10px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-300 px-1.5 py-0.5 rounded font-bold">
                      AI 自评 {selectedNode.confidence}% · 未校准
                    </span>
                  )}
                  {selectedNode.type === 'root' && reliability && (
                    <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border font-bold ${reliability.cls}`}>
                      信源可靠度：{reliability.label}
                    </span>
                  )}
                </div>
                <h4 className="text-sm font-serif font-black text-stone-950 leading-snug flex items-start gap-1.5">
                  <span>{selectedNode.iconSymbol}</span>
                  <span>{selectedNode.label}</span>
                </h4>
                <div className="flex items-center gap-1 text-[10px] font-mono text-stone-500">
                  <Clock className="w-3 h-3" />
                  <span>
                    {selectedNode.type === 'root' ? '触发时间' : '传导时间窗'}：
                    {selectedNode.type === 'root'
                      ? seedCard?.triggerTime || selectedNode.timeWindow || '未标注'
                      : selectedNode.timeWindow || '未标注'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNode(null)}
                className="p-1 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-100 cursor-pointer shrink-0"
                aria-label="关闭节点详情"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-3 space-y-4">
              {/* 推演逻辑链 */}
              {nodeContext && nodeContext.chain.length > 1 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">
                    {selectedNode.type === 'structure' || selectedNode.type === 'impact' ? '结构关系' : '推演逻辑链'}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 text-[10px] font-serif">
                    {nodeContext.chain.map((label, index) => (
                      <React.Fragment key={`chain-${index}`}>
                        {index > 0 && <ChevronRight className="w-3 h-3 text-stone-400" />}
                        <span className={`px-1.5 py-0.5 rounded ${index === nodeContext.chain.length - 1 ? 'bg-stone-900 text-white font-bold' : 'bg-stone-100 text-stone-700 border border-stone-200'}`}>
                          {label}
                        </span>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              )}

              {selectedNode.type === 'root' && seedCard ? (
                <>
                  {/* 事件坐标 */}
                  <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                    <span className="rounded border border-stone-200 bg-stone-50 px-2 py-1 text-stone-700">
                      事件坐标：{seedCard.coordinate}
                    </span>
                    <span className="rounded border border-stone-200 bg-stone-50 px-2 py-1 text-stone-700">
                      触发时间：{seedCard.triggerTime || '未标注'}
                    </span>
                  </div>

                  {/* 核心事实要素：只展示事实提纯，不粘贴原文 */}
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">核心事实要素</div>
                    {seedCard.facts.length > 0 ? (
                      <ul className="space-y-1.5">
                        {seedCard.facts.map((fact, index) => (
                          <li
                            key={`seed-fact-${index}`}
                            className="rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-[11px] leading-relaxed"
                          >
                            <span className="font-serif font-bold text-stone-900">{fact.subject}</span>
                            <span className="text-stone-700">：{fact.action}</span>
                            {fact.object && <span className="text-stone-600">（{fact.object}）</span>}
                            {fact.impact && <span className="block text-stone-500 mt-0.5">影响：{fact.impact}</span>}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <>
                        <div className="rounded-lg border border-dashed border-stone-300 bg-stone-50 px-3 py-2 text-[11px] text-stone-600 leading-relaxed">
                          尚未生成事实提纯。完成深度解读后会自动提取 3 条核心事实；这里不会直接粘贴原文。
                        </div>
                        {(article.oneSentenceVerdict || article.summary) && (
                          <div className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
                            <div className="text-[9px] font-mono text-stone-400">原文摘要（已清洗，非事实提纯）</div>
                            <p className="mt-1 text-[11px] leading-relaxed text-stone-700">
                              {renderInlineRich(cleanDisplayText(article.oneSentenceVerdict || article.summary, 120))}
                            </p>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* 事件驱动基因 */}
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">事件驱动基因</div>
                    {seedCard.drivers.length > 0 ? (
                      <ol className="list-decimal list-inside space-y-1 text-[11px] leading-relaxed text-stone-700">
                        {seedCard.drivers.map((driver, index) => (
                          <li key={`seed-driver-${index}`}>{renderInlineRich(driver)}</li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-[11px] text-stone-500">尚未生成始发动能。</p>
                    )}
                  </div>

                  {/* 拓扑辐射动能 */}
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">拓扑辐射动能</div>
                    {seedCard.downstream.length > 0 ? (
                      <>
                        <p className="text-[11px] text-stone-600">
                          该始发事件将向下游释放 {seedCard.downstream.length} 条主要冲击波：
                        </p>
                        <ul className="space-y-1 text-[11px] text-stone-700">
                          {seedCard.downstream.map((node) => (
                            <li key={`seed-down-${node.id}`} className="flex items-start gap-1">
                              <ArrowRight className="w-3 h-3 mt-0.5 text-stone-400 shrink-0" />
                              <button
                                type="button"
                                onClick={() => setSelectedNode(node)}
                                className="text-left hover:text-[#E3120B] underline-offset-2 hover:underline cursor-pointer"
                              >
                                {node.label}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      <p className="text-[11px] text-stone-500">尚未生成下游推演。</p>
                    )}
                  </div>
                </>
              ) : (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">传导机制</div>
                  <p className="text-xs text-stone-800 leading-relaxed bg-[#FAF8F5] p-3 rounded-lg border border-stone-200">
                    {selectedNode.description
                      ? renderInlineRich(cleanDisplayText(selectedNode.description, 300))
                      : '该节点暂无说明。'}
                  </p>
                </div>
              )}

              {/* 原文依据：由服务端从已核验事实回填，模型不能自报“已核实” */}
              {selectedNode.evidenceQuote && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">
                    <span className="flex items-center gap-1">
                      <Quote className="w-3 h-3" />
                      <span>原文依据</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[9px] font-mono normal-case tracking-normal ${
                        selectedNode.evidenceVerified
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-amber-300 bg-amber-50 text-amber-800'
                      }`}
                    >
                      <BadgeCheck className="w-2.5 h-2.5" />
                      {selectedNode.evidenceVerified ? '已逐字核验' : '未通过逐字核验'}
                    </span>
                  </div>
                  <blockquote
                    className={`rounded-lg border-l-4 px-3 py-2 text-[11px] leading-relaxed ${
                      selectedNode.evidenceVerified
                        ? 'border-emerald-400 bg-emerald-50/60 text-stone-800'
                        : 'border-amber-400 bg-amber-50/60 text-stone-800'
                    }`}
                  >
                    “{selectedNode.evidenceQuote}”
                  </blockquote>
                </div>
              )}

              {/* 历史前情参照：只使用文章已生成的真实前情，不编造案例 */}
              {selectedNode.type !== 'root' && (article.backstoryTimeline?.length || 0) > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">历史前情参照</div>
                  <ul className="space-y-1.5">
                    {article.backstoryTimeline!.slice(0, 3).map((item, index) => (
                      <li key={`backstory-${index}`} className="text-[11px] leading-relaxed text-stone-700 bg-white border border-stone-200 rounded-lg px-2.5 py-2">
                        <span className="font-mono text-stone-500 mr-1">{item.date}</span>
                        <span>{item.event}</span>
                        {item.relevance && <span className="block text-stone-500 mt-0.5">与本文关系：{item.relevance}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 受影响领域 */}
              {selectedNode.sectors && selectedNode.sectors.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">受影响领域</div>
                  <div className="flex flex-wrap gap-1">
                    {selectedNode.sectors.map((sector) => (
                      <span key={sector} className="text-[10px] font-serif bg-sky-50 text-sky-800 border border-sky-200 px-1.5 py-0.5 rounded">
                        {sector}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* 上游 / 下游 */}
              {(nodeContext?.parents.length || nodeContext?.children.length) ? (
                <div className="space-y-2 text-[11px]">
                  {nodeContext!.parents.length > 0 && (
                    <div>
                      <span className="font-serif font-bold text-stone-500">上游依据：</span>
                      <span className="text-stone-800">{nodeContext!.parents.map((n) => n.label).join('；')}</span>
                    </div>
                  )}
                  {nodeContext!.children.length > 0 && (
                    <div>
                      <span className="font-serif font-bold text-stone-500">下游影响：</span>
                      <span className="text-stone-800">{nodeContext!.children.map((n) => n.label).join('；')}</span>
                    </div>
                  )}
                </div>
              ) : null}

              {/* 节点反馈闭环：写入服务端，供后续评测与提示词迭代 */}
              <div className="space-y-1.5 border-t border-stone-100 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="text-[10px] font-serif font-bold text-stone-500 uppercase tracking-wider">这条推演是否成立？</div>
                  <div className="flex items-center gap-1">
                    {([0, 30] as const).map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => setFeedbackWindow(days)}
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                          feedbackWindow === days
                            ? 'border-stone-800 bg-stone-900 text-white'
                            : 'border-stone-300 bg-white text-stone-600 hover:border-stone-500'
                        }`}
                      >
                        {days === 0 ? '全部时间' : '近 30 天'}
                      </button>
                    ))}
                    <select
                      value={feedbackRole}
                      onChange={(event) =>
                        setFeedbackRole(event.target.value as typeof feedbackRole)
                      }
                      className="px-1 py-0.5 rounded border border-stone-300 bg-white text-[10px] text-stone-600"
                    >
                      <option value="all">全部角色</option>
                      <option value="admin">admin</option>
                      <option value="analyst">analyst</option>
                      <option value="editor">editor</option>
                      <option value="viewer">viewer</option>
                    </select>
                  </div>
                </div>
                <p className="text-[10px] text-stone-400 leading-relaxed">
                  统计范围：
                  {feedbackScope.windowDays ? `近 ${feedbackScope.windowDays} 天` : '全部时间'}
                  {' · '}
                  {feedbackScope.role ? `角色 ${feedbackScope.role}` : '全部角色'}
                  {feedbackTotal > 0 ? ` · 共 ${feedbackTotal} 次判断` : ' · 当前口径下暂无判断'}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void submitNodeFeedback('accurate')}
                    disabled={feedbackPending === selectedNode.id}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-serif font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                      myFeedback[selectedNode.id] === 'accurate'
                        ? 'border-emerald-500 bg-emerald-600 text-white'
                        : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                    }`}
                  >
                    <ThumbsUp className="w-3.5 h-3.5" />
                    <span>准确</span>
                    {feedbackStats[selectedNode.id]?.accurate ? (
                      <span className="font-mono opacity-80">({feedbackStats[selectedNode.id].accurate})</span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => void submitNodeFeedback('weak')}
                    disabled={feedbackPending === selectedNode.id}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-serif font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                      myFeedback[selectedNode.id] === 'weak'
                        ? 'border-amber-500 bg-amber-600 text-white'
                        : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                    }`}
                  >
                    <ThumbsDown className="w-3.5 h-3.5" />
                    <span>牵强</span>
                    {feedbackStats[selectedNode.id]?.weak ? (
                      <span className="font-mono opacity-80">({feedbackStats[selectedNode.id].weak})</span>
                    ) : null}
                  </button>
                </div>
                {myFeedback[selectedNode.id] && (
                  <p className="text-[10px] text-stone-500 leading-relaxed">
                    已记录你的判断：{myFeedback[selectedNode.id] === 'accurate' ? '准确' : '牵强'}。反馈用于后续评测与提示词迭代。
                  </p>
                )}
                {feedbackError && <p className="text-[10px] text-red-700">{feedbackError}</p>}
              </div>

              {/* 动作区 */}
              <div className="flex flex-col gap-2 pt-1">
                {selectedNode.type !== 'root' && selectedNode.matchedArticle && onOpenArticle && (
                  <button
                    type="button"
                    onClick={() => onOpenArticle(selectedNode.matchedArticle!)}
                    className="w-full px-3 py-2 bg-[#E3120B] hover:bg-red-700 text-white rounded-lg text-xs font-serif font-bold transition-all shadow-xs flex items-center justify-center space-x-1.5 cursor-pointer"
                  >
                    <span>立即阅读此关联文章</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
                {selectedNode.term && onOpenTermExplain && (
                  <button
                    type="button"
                    onClick={() => onOpenTermExplain(selectedNode.term!)}
                    className="w-full px-3 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-serif font-bold transition-all shadow-xs flex items-center justify-center space-x-1.5 cursor-pointer"
                  >
                    <span>调阅「{selectedNode.term}」概念释义</span>
                  </button>
                )}
                {(selectedNode.type === 'ripple1' || selectedNode.type === 'ripple2' || selectedNode.type === 'ripple3') && onSelectTab && (
                  <button
                    type="button"
                    onClick={() => onSelectTab('forecast_arena')}
                    className="w-full px-3 py-2 bg-stone-900 hover:bg-stone-800 text-white rounded-lg text-xs font-serif font-bold transition-all shadow-xs flex items-center justify-center space-x-1.5 cursor-pointer"
                  >
                    <span>前往「推演与预测」</span>
                  </button>
                )}
                {/* 原文入口只在卡片最底部，且只作为“去看原文”，不在这里复读全文 */}
                {selectedNode.type === 'root' && seedCard?.sourceUrl && (
                  <a
                    href={seedCard.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full px-3 py-2 border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 rounded-lg text-xs font-serif font-bold transition-colors flex items-center justify-center space-x-1.5"
                  >
                    <span>查看 {seedCard.profile?.displayName || article.sourceName || '原文'} 原文报道</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              <div className="flex items-start justify-between gap-2 text-[10px] text-stone-400 font-serif border-t border-stone-100 pt-2">
                <div className="flex items-start gap-1 min-w-0">
                  <Info className="w-3 h-3 shrink-0 mt-0.5" />
                  <span>
                    {selectedNode.type === 'structure' || selectedNode.type === 'impact'
                      ? '结构节点仅反映文中已陈述的变化/影响，不代表因果推断。'
                      : '因果链由模型基于本文材料推演，存在未校准误差；请结合原文与多源信源交叉判断。'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void copyCard()}
                  className="shrink-0 inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2 py-1 text-[10px] font-serif font-bold text-stone-700 hover:bg-stone-50 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copied ? '已复制' : '复制情报卡'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between text-[11px] text-stone-500 font-serif">
        <span className="flex items-center gap-1">
          <Info className="w-3.5 h-3.5 text-stone-400" />
          <span>拖拽节点可调整位置，滚轮缩放画布；点击节点打开右侧情报卡片。</span>
        </span>
        {onSelectTab && (
          <button
            type="button"
            onClick={() => onSelectTab('forecast_arena')}
            className="text-[#E3120B] font-bold hover:text-red-800 cursor-pointer"
          >
            查看完整未来推演 ↗
          </button>
        )}
      </div>
    </div>
  );
};

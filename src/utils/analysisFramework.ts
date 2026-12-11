/**
 * 深度分析框架：模块清单、完成度评估与确定性补全。
 *
 * 目标：任何新闻进入系统后，都按同一套模块骨架检查：
 * - AI 模块缺失/不合格 → 明确标为 missing/blocked；
 * - 确定性模块（领域指标、产业图谱归一、时间轴边界）→ 自动补全/清洗；
 * - 前端可据此展示统一的“分析框架完成度”，而不是每个页面各自判断。
 */
import type { NewsArticle } from '../types';
import { detectAnalysisDomain, ANALYSIS_DOMAIN_LABELS } from './analysisDomain';
import { groundedWatchPointSet } from './articleGrounding';
import { normalizeIndustryGraph } from './industryGraph';
import { sanitizeBackstoryTimeline } from './timelineSanitize';

export type AnalysisModuleId =
  | 'factTable'
  | 'sevenElements'
  | 'timeline'
  | 'coreLogic'
  | 'stakeholders'
  | 'bullBear'
  | 'causalGraph'
  | 'multiSource'
  | 'industryGraph';

export type AnalysisModuleStatus = 'ready' | 'blocked' | 'fallback' | 'missing';

export interface AnalysisModuleState {
  id: AnalysisModuleId;
  label: string;
  status: AnalysisModuleStatus;
  detail: string;
}

export interface AnalysisFrameworkStatus {
  domain: string;
  modules: AnalysisModuleState[];
  readyCount: number;
  total: number;
}

const MODULE_LABELS: Record<AnalysisModuleId, string> = {
  factTable: '事实表',
  sevenElements: '七要素',
  timeline: '全景时间轴',
  coreLogic: '底层逻辑',
  stakeholders: '利益相关方',
  bullBear: '正反方博弈',
  causalGraph: '因果图',
  multiSource: '多源验证',
  industryGraph: '产业图谱',
};

export function assessArticleAnalysisStatus(article: NewsArticle): AnalysisFrameworkStatus {
  const domainId = detectAnalysisDomain(article);
  const modules: AnalysisModuleState[] = [];
  const push = (id: AnalysisModuleId, status: AnalysisModuleStatus, detail: string) => {
    modules.push({ id, label: MODULE_LABELS[id], status, detail });
  };

  const facts = article.rippleEffect?.factTable || [];
  push(
    'factTable',
    facts.length >= 8 ? 'ready' : facts.length > 0 ? 'fallback' : 'missing',
    facts.length > 0 ? `${facts.length} 条事实` : '尚未抽取事实表'
  );

  const seven = article.sevenElements;
  const sevenBlocked = article.sevenElementsQuality?.passed === false;
  push(
    'sevenElements',
    sevenBlocked ? 'blocked' : seven ? 'ready' : 'missing',
    sevenBlocked ? '质量闸门拦截' : seven ? '已生成' : '尚未生成'
  );

  const timeline = sanitizeBackstoryTimeline(article.backstoryTimeline, {
    eventDate: article.publishedAt || article.sourceDate || article.date,
    articleTitle: article.title,
  }).nodes;
  push(
    'timeline',
    timeline.length >= 3 ? 'ready' : timeline.length > 0 ? 'fallback' : 'missing',
    timeline.length > 0 ? `${timeline.length} 个前情节点` : '尚未生成'
  );

  const core = article.coreLogic;
  push(
    'coreLogic',
    core?.essence && Array.isArray(core.points) && core.points.length > 0
      ? 'ready'
      : 'missing',
    core?.essence ? '已生成' : '尚未生成'
  );

  const stakeholders = article.stakeholderImpact || [];
  const stakeBlocked = article.stakeholderImpactQuality?.passed === false;
  push(
    'stakeholders',
    stakeBlocked ? 'blocked' : stakeholders.length >= 3 ? 'ready' : stakeholders.length > 0 ? 'fallback' : 'missing',
    stakeBlocked ? '质量闸门拦截' : stakeholders.length > 0 ? `${stakeholders.length} 个相关方` : '尚未生成'
  );

  const debate = article.bullBearDebate;
  const debateBlocked = article.bullBearDebateQuality?.passed === false;
  push(
    'bullBear',
    debateBlocked ? 'blocked' : debate?.bull?.length && debate?.bear?.length ? 'ready' : 'missing',
    debateBlocked ? '质量闸门拦截' : debate ? '已生成' : '尚未生成'
  );

  const graph = article.rippleEffect?.causalGraph;
  const graphBlocked = article.rippleEffect?.causalGraphQuality?.passed === false;
  push(
    'causalGraph',
    graphBlocked ? 'blocked' : (graph?.nodes?.length || 0) >= 8 ? 'ready' : graph ? 'fallback' : 'missing',
    graphBlocked ? '质量闸门拦截' : graph ? `${graph.nodes.length} 个节点` : '尚未生成'
  );

  const sources = article.rippleEffect?.multiSources || [];
  const distinctSources = new Set(
    sources.map((source) => String(source.sourceName || '').trim()).filter(Boolean)
  ).size;
  push(
    'multiSource',
    distinctSources >= 2 ? 'ready' : distinctSources === 1 ? 'fallback' : 'missing',
    distinctSources > 0 ? `${distinctSources} 家信源` : '尚未验证'
  );

  const industryNodes = normalizeIndustryGraph(article.rippleEffect?.knowledgeGraph, article);
  push(
    'industryGraph',
    industryNodes.length >= 3 ? 'ready' : industryNodes.length > 0 ? 'fallback' : 'missing',
    industryNodes.length > 0 ? `${industryNodes.length} 个产业实体` : '尚未生成'
  );

  return {
    domain: ANALYSIS_DOMAIN_LABELS[domainId],
    modules,
    readyCount: modules.filter((module) => module.status === 'ready').length,
    total: modules.length,
  };
}

export interface AnalysisFrameworkResult {
  article: NewsArticle;
  status: AnalysisFrameworkStatus;
}

/**
 * 确定性补全：只补“可确定”的部分，不伪造 AI 结论。
 * - coreLogic 缺失行业指标时，用统一领域库补齐；
 * - 产业图谱剔除媒体/补齐角色；
 * - 时间轴做边界过滤与精确日期修正。
 */
export function ensureAnalysisFramework(article: NewsArticle): AnalysisFrameworkResult {
  const next: NewsArticle = { ...article };
  const domainId = detectAnalysisDomain(next);
  const metrics = groundedWatchPointSet(next).metrics;

  if (next.coreLogic) {
    next.coreLogic = {
      ...next.coreLogic,
      industryDomain: next.coreLogic.industryDomain || ANALYSIS_DOMAIN_LABELS[domainId],
      watchMetrics:
        next.coreLogic.watchMetrics && next.coreLogic.watchMetrics.length >= 3
          ? next.coreLogic.watchMetrics
          : metrics,
    };
  }

  if (next.rippleEffect?.knowledgeGraph) {
    next.rippleEffect = {
      ...next.rippleEffect,
      knowledgeGraph: normalizeIndustryGraph(next.rippleEffect.knowledgeGraph, next),
    };
  }

  if (Array.isArray(next.backstoryTimeline)) {
    next.backstoryTimeline = sanitizeBackstoryTimeline(next.backstoryTimeline, {
      eventDate: next.publishedAt || next.sourceDate || next.date,
      articleTitle: next.title,
    }).nodes;
  }

  return { article: next, status: assessArticleAnalysisStatus(next) };
}

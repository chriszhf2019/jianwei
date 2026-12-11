import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { UserPersona, NewsArticle, SnapshotResponse, type PredictionContract } from '../../types';
import { StrategicMetricsBar } from './StrategicMetricsBar';
import { SituationReadoutPanel } from './SituationReadoutPanel';
import { FrequentPatternPanel } from './FrequentPatternPanel';
import { SentimentHeatmap24h } from './SentimentHeatmap24h';
import { IntelligenceDensityCurve } from './IntelligenceDensityCurve';
import { DataSourceHealthPanel } from './DataSourceHealthPanel';
import { ProcessingPipelinePanel } from './ProcessingPipelinePanel';
import { EntityCoveragePanel } from './EntityCoveragePanel';
import { SyndicationPanel } from './SyndicationPanel';
import { SourceArchivePanel } from './SourceArchivePanel';
import { MentionRegionAIPanel } from './MentionRegionAIPanel';
import { RegionDependenceWidget } from './RegionDependenceWidget';
import { RegionIntelligencePanel } from './RegionIntelligencePanel';
import { TodayBlindspotWidget } from './TodayBlindspotWidget';
import { TomorrowWatchlistWidget } from './TomorrowWatchlistWidget';
import { CrossEventNexusPanel } from './CrossEventNexusPanel';
import { AIStrategicAdvisor } from './AIStrategicAdvisor';
import { DynamicHeatTrendChart } from './DynamicHeatTrendChart';
import { DynamicSentimentTrendChart } from './DynamicSentimentTrendChart';
import { StrategicThreeTierCenter } from './StrategicThreeTierCenter';
import { TopicBreakoutForecastChart } from './TopicBreakoutForecastChart';
import { StrategicActionPlaybook } from './StrategicActionPlaybook';
import { SupplyChainStressSimulator } from './SupplyChainStressSimulator';
import { CompetitorDynamicRadar } from './CompetitorDynamicRadar';
import {
  Flame,
  Activity,
  Info,
  Database,
  RefreshCw,
  MapPin,
  Bot,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Radio,
  Layers,
  ArrowRight,
  BookOpenCheck,
  FileSearch,
  GitBranch,
} from 'lucide-react';

import { useAIProvider } from '../../hooks/useAIProvider';
import { articleSortTime, filterRecentArticles } from '../../utils/articleTime';
import { deriveCrossEventTop } from '../../utils/arrivalPanels';
import { buildEvidenceProfile } from '../../utils/evidenceProfile';
import { buildEventBundles } from '../../utils/decisionWorkflow';
import { evaluateEarlyFalsificationTriggers } from '../../utils/earlyFalsification';
import { SECTOR_TAXONOMY, detectSectors } from '../../utils/sectorTaxonomy';
import { SITUATION_THRESHOLDS } from './SituationReadoutPanel';
import { FeatureSummary } from '../common/FeatureSummary';
import type { FeatureSummaryId } from '../../utils/featureSummaries';
import { logUserActivity, setScenarioTaskContext } from '../../utils/activityTracker';

type SnapshotStatus = 'loading' | 'ok' | 'error';
export type HubSection = 'overview' | 'signals' | 'sources' | 'regions' | 'advisor';
type HubRecentDays = 7 | 14 | 30;
type OverviewChapterId = 'focus' | 'trends' | 'structure' | 'action';
type ScenarioTool = 'playbook' | 'advisor' | 'sandbox';
type ScenarioSandboxPanel = 'supply' | 'competitor';

interface ScenarioWorkspaceState {
  activeTool: ScenarioTool;
  sandboxPanel: ScenarioSandboxPanel;
  evidenceArticleId: string | null;
  evidenceArticleTitle: string | null;
  usedTools: ScenarioTool[];
}

const SCENARIO_WORKSPACE_KEY = 'jianwei:scenario-workspace-v1';
const DEFAULT_SCENARIO_WORKSPACE: ScenarioWorkspaceState = {
  activeTool: 'playbook',
  sandboxPanel: 'supply',
  evidenceArticleId: null,
  evidenceArticleTitle: null,
  usedTools: [],
};

function readScenarioWorkspace(recentDays: HubRecentDays): ScenarioWorkspaceState {
  try {
    const raw = sessionStorage.getItem(`${SCENARIO_WORKSPACE_KEY}:${recentDays}`);
    if (!raw) return DEFAULT_SCENARIO_WORKSPACE;
    const parsed = JSON.parse(raw) as Partial<ScenarioWorkspaceState>;
    const activeTool: ScenarioTool = parsed.activeTool === 'advisor' || parsed.activeTool === 'sandbox'
      ? parsed.activeTool
      : 'playbook';
    const sandboxPanel: ScenarioSandboxPanel = parsed.sandboxPanel === 'competitor' ? 'competitor' : 'supply';
    const usedTools = Array.isArray(parsed.usedTools)
      ? parsed.usedTools.filter((tool): tool is ScenarioTool => tool === 'playbook' || tool === 'advisor' || tool === 'sandbox')
      : [];
    return {
      activeTool,
      sandboxPanel,
      evidenceArticleId: parsed.evidenceArticleId ? String(parsed.evidenceArticleId) : null,
      evidenceArticleTitle: parsed.evidenceArticleTitle ? String(parsed.evidenceArticleTitle) : null,
      usedTools: Array.from(new Set(usedTools)),
    };
  } catch {
    return DEFAULT_SCENARIO_WORKSPACE;
  }
}

function writeScenarioWorkspace(recentDays: HubRecentDays, workspace: ScenarioWorkspaceState): void {
  try {
    sessionStorage.setItem(`${SCENARIO_WORKSPACE_KEY}:${recentDays}`, JSON.stringify(workspace));
  } catch {
    // Session persistence only supports continuation; the workflow remains usable without it.
  }
}

/** 情报中心「最近」窗口可选项（含今天） */
const HUB_RECENT_DAY_OPTIONS: HubRecentDays[] = [7, 14, 30];

/** 近窗 / 全库口径徽标：短、统一，避免面板文案再说不清 */
const HubScopeBadge: React.FC<{ scope: 'recent' | 'corpus'; days?: number }> = ({ scope, days }) => (
  <span
    className={`inline-flex items-center px-1.5 py-0.5 rounded font-mono text-[10px] font-bold border ${
      scope === 'recent'
        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
        : 'bg-stone-100 text-stone-700 border-stone-300'
    }`}
    title={scope === 'recent' ? `近 ${days ?? 7} 个日历日（含今天）切片` : '全库 / snapshot 派生，不随近窗切换'}
  >
    {scope === 'recent' ? '近窗' : '全库'}
  </span>
);

/** Tab 内一行故事线导读 */
const HubStoryline: React.FC<{ steps: string[] }> = ({ steps }) => (
  <ol className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-600">
    {steps.map((step, index) => (
      <li key={step} className="inline-flex items-center gap-1.5">
        {index > 0 && <span className="text-stone-300 font-mono">→</span>}
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-stone-200">
          <span className="font-mono text-[10px] text-stone-400">{index + 1}</span>
          <span className="font-serif font-bold text-stone-800">{step}</span>
        </span>
      </li>
    ))}
  </ol>
);

/** 总览章节折叠壳：默认由父级控制开合 */
const HubOverviewChapter: React.FC<{
  id: OverviewChapterId;
  title: string;
  subtitle: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  badge?: React.ReactNode;
}> = ({ id, title, subtitle, open, onToggle, children, badge }) => (
  <section id={`hub-chapter-${id}`} className="bg-white border-2 border-stone-800 rounded-2xl overflow-hidden scroll-mt-24">
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="w-full flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 text-left hover:bg-stone-50 transition-colors"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-stone-900 text-white text-[11px] font-mono font-bold">
            {id === 'focus' ? '①' : id === 'trends' ? '②' : id === 'structure' ? '③' : '行'}
          </span>
          <h3 className="text-base font-serif font-black text-stone-950">{title}</h3>
          {badge}
        </div>
        <p className="text-[11px] text-stone-500 leading-relaxed pl-8">{subtitle}</p>
      </div>
      {open ? <ChevronDown className="w-4 h-4 text-stone-500 shrink-0 mt-1" /> : <ChevronRight className="w-4 h-4 text-stone-500 shrink-0 mt-1" />}
    </button>
    {open && <div className="px-4 sm:px-5 pb-5 space-y-6 border-t border-stone-200 pt-4">{children}</div>}
  </section>
);

interface IntelligenceHubViewProps {
  selectedPersona: UserPersona;
  contextArticles: NewsArticle[];
  snapshot: SnapshotResponse | null;
  snapshotStatus: SnapshotStatus;
  onRefreshSnapshot: () => void;
  onOpenSettings?: () => void;
  onSelectArticleTitle?: (title: string) => void;
  onOpenArticleById?: (articleId: string) => void;
  onOpenTermExplain?: (term: string) => void;
  predictionContracts?: PredictionContract[];
  /** 跳转地区深潜工作台（主体×矩阵×三级下钻×组合），可带目标地区与赛道 */
  onGoRegion?: (target?: { region: string; sectorId: string }) => void;
  initialSection?: HubSection;
  onSectionChange?: (section: HubSection) => void;
  /** 共现候选直接进入研究空间 */
  onStartResearch?: (draft: import('../../utils/researchCase').ResearchCaseDraft) => void;
}

export const IntelligenceHubView: React.FC<IntelligenceHubViewProps> = ({
  selectedPersona,
  contextArticles,
  snapshot,
  snapshotStatus,
  onRefreshSnapshot,
  onOpenSettings,
  onSelectArticleTitle,
  onOpenArticleById,
  onOpenTermExplain,
  predictionContracts = [],
  onGoRegion,
  initialSection = 'signals',
  onSectionChange,
  onStartResearch,
}) => {
  const { provider: aiProvider, loading: aiLoading } = useAIProvider();
  const [section, setSection] = useState<HubSection>(initialSection);
  const [recentDays, setRecentDays] = useState<HubRecentDays>(7);
  const [scenarioWorkspace, setScenarioWorkspace] = useState<ScenarioWorkspaceState>(
    () => readScenarioWorkspace(7)
  );
  const scenarioWorkspaceRef = useRef(scenarioWorkspace);
  const loggedScenarioOpenRef = useRef(new Set<string>());
  /** 总览三章：默认只开第 1 章；行动手册默认收起 */
  const [openChapters, setOpenChapters] = useState<Record<OverviewChapterId, boolean>>({
    focus: true,
    trends: false,
    structure: false,
    action: false,
  });

  useEffect(() => {
    // 旧链接可能仍带 overview：首页已经承载了态势总览，这里落到「找信号」
    setSection(initialSection === 'overview' ? 'signals' : initialSection);
  }, [initialSection]);

  useEffect(() => {
    const next = readScenarioWorkspace(recentDays);
    scenarioWorkspaceRef.current = next;
    setScenarioWorkspace(next);
  }, [recentDays]);

  const openSection = (nextSection: HubSection) => {
    setSection(nextSection);
    onSectionChange?.(nextSection);
  };

  const recentArticles = useMemo(
    () => filterRecentArticles(contextArticles, recentDays),
    [contextArticles, recentDays]
  );
  const earlyAlerts = useMemo(() => {
    if (predictionContracts.length === 0 || recentArticles.length === 0) return [];
    return evaluateEarlyFalsificationTriggers(predictionContracts, buildEventBundles(recentArticles));
  }, [predictionContracts, recentArticles]);
  const scenarioEntityId = `intelligence:scenario:${recentDays}d`;

  const persistScenarioWorkspace = useCallback((next: ScenarioWorkspaceState) => {
    scenarioWorkspaceRef.current = next;
    setScenarioWorkspace(next);
    writeScenarioWorkspace(recentDays, next);
  }, [recentDays]);

  const trackScenario = useCallback((action: string, metadata: Record<string, any> = {}) => {
    void logUserActivity({
      action,
      entityType: 'scenario',
      entityId: scenarioEntityId,
      metadata: { ...metadata, recentDays },
    });
  }, [recentDays, scenarioEntityId]);

  useEffect(() => {
    if (section !== 'advisor' || loggedScenarioOpenRef.current.has(scenarioEntityId)) return;
    loggedScenarioOpenRef.current.add(scenarioEntityId);
    trackScenario('scenario.open', {
      articleCount: recentArticles.length,
      activeTool: scenarioWorkspaceRef.current.activeTool,
    });
  }, [recentArticles.length, scenarioEntityId, section, trackScenario]);

  const selectScenarioTool = (tool: ScenarioTool) => {
    const current = scenarioWorkspaceRef.current;
    if (current.activeTool === tool) return;
    persistScenarioWorkspace({ ...current, activeTool: tool });
    trackScenario('scenario.method_selected', { tool, from: current.activeTool });
  };

  const selectSandboxPanel = (panel: ScenarioSandboxPanel) => {
    const current = scenarioWorkspaceRef.current;
    if (current.sandboxPanel === panel) return;
    persistScenarioWorkspace({ ...current, sandboxPanel: panel });
    trackScenario('scenario.sandbox_panel_selected', { panel });
  };

  const markScenarioUsed = useCallback((tool: ScenarioTool, reason: string) => {
    const current = scenarioWorkspaceRef.current;
    if (current.usedTools.includes(tool)) return;
    persistScenarioWorkspace({ ...current, usedTools: [...current.usedTools, tool] });
    trackScenario('scenario.method_used', { tool, reason });
  }, [persistScenarioWorkspace, trackScenario]);

  const rememberScenarioEvidence = useCallback((
    articleId: string,
    articleTitle: string | null | undefined,
    tool: ScenarioTool
  ) => {
    const current = scenarioWorkspaceRef.current;
    persistScenarioWorkspace({
      ...current,
      evidenceArticleId: articleId,
      evidenceArticleTitle: articleTitle || articleId,
    });
    setScenarioTaskContext({
      taskId: scenarioEntityId,
      articleId,
      articleTitle: articleTitle || undefined,
    });
    trackScenario('scenario.evidence_opened', { tool, articleId });
  }, [persistScenarioWorkspace, scenarioEntityId, trackScenario]);

  const handleScenarioEvidenceOpened = (articleId: string, tool: ScenarioTool) => {
    const article = recentArticles.find((item) => item.id === articleId);
    rememberScenarioEvidence(articleId, article?.title, tool);
  };

  const startScenarioJudgment = () => {
    const articleId = scenarioWorkspaceRef.current.evidenceArticleId;
    if (!articleId) return;
    const article = recentArticles.find((item) => item.id === articleId);
    setScenarioTaskContext({
      taskId: scenarioEntityId,
      articleId,
      articleTitle: article?.title || scenarioWorkspaceRef.current.evidenceArticleTitle || undefined,
    });
    trackScenario('scenario.judgment_started', { articleId, usedTools: scenarioWorkspaceRef.current.usedTools });
    if (onOpenArticleById) onOpenArticleById(articleId);
    else if (article?.title) onSelectArticleTitle?.(article.title);
  };
  const categoryCount = snapshot ? Object.keys(snapshot.derived.categoryCounts || {}).length : 0;
  const totalCorpusCount = snapshot?.meta?.corpusSize ?? contextArticles.length;
  const recentCount = recentArticles.length;
  const traceableCount = snapshot?.derived?.traceableCount !== undefined
    ? snapshot.derived.traceableCount
    : recentArticles.filter(
        (article) => (Boolean(article.sourceUrl) || Boolean(article.sourceName && (article.sourceDate || article.date))) && articleSortTime(article) > 0
      ).length;


  const sections: Array<{
    id: HubSection;
    label: string;
    icon: React.ReactNode;
    badge?: string;
    badgeTone?: 'neutral' | 'corpus' | 'alert';
  }> = [
    // 「看态势」的指标、趋势与结构已铺在首页（情报中心主页），这里只保留深入工具
    { id: 'signals', label: '找信号', icon: <Flame className="w-4 h-4" /> },
    {
      id: 'sources',
      label: '查来源',
      icon: <Database className="w-4 h-4" />,
      badge: totalCorpusCount > 0 ? `全库 ${totalCorpusCount}` : undefined,
      badgeTone: 'corpus',
    },
    { id: 'regions', label: '看地区', icon: <MapPin className="w-4 h-4" /> },
    {
      id: 'advisor',
      label: '做推演',
      icon: <Bot className="w-4 h-4" />,
      badge: earlyAlerts.length > 0 ? `预警 ${earlyAlerts.length}` : undefined,
      badgeTone: 'alert',
    },
  ];
  const sectionFeatureId: Record<HubSection, FeatureSummaryId> = {
    overview: 'intelligence-overview',
    signals: 'intelligence-signals',
    sources: 'intelligence-sources',
    regions: 'intelligence-regions',
    advisor: 'intelligence-advisor',
  };

  const toggleChapter = (id: OverviewChapterId) => {
    setOpenChapters((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const jumpChapter = (id: OverviewChapterId) => {
    setOpenChapters((prev) => ({ ...prev, [id]: true }));
    requestAnimationFrame(() => {
      document.getElementById(`hub-chapter-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const corpusSnapshotBlock = (
    <div className="bg-stone-50 border border-stone-200 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center space-x-2 min-w-0">
          <Database className="w-4 h-4 text-emerald-600 shrink-0" />
          <div className="min-w-0">
            <h4 className="text-sm font-serif font-bold text-stone-950 flex items-center gap-2 flex-wrap">
              语料快照 · 服务端派生
              <HubScopeBadge scope="corpus" />
            </h4>
            <p className="text-[10px] text-stone-500">GET /api/snapshot · 全库口径，不随近窗切换</p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
              snapshotStatus === 'ok'
                ? snapshot?.meta.demo
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                : snapshotStatus === 'error'
                  ? 'bg-red-50 text-red-700 border-red-300'
                  : 'bg-stone-100 text-stone-600 border-stone-300'
            }`}
          >
            {snapshotStatus === 'ok'
              ? snapshot?.meta.demo
                ? '演示语料'
                : snapshot?.meta.corpusSize === 0
                  ? '暂无语料'
                  : snapshot?.meta.corpus === 'live'
                    ? '实时语料 · 在线'
                    : '运行时语料'
              : snapshotStatus === 'error'
                ? '接口不可达'
                : '加载中…'}
          </span>
          <button
            onClick={onRefreshSnapshot}
            disabled={snapshotStatus === 'loading'}
            className="px-2.5 py-1 bg-stone-900 hover:bg-stone-700 disabled:opacity-40 text-white rounded-lg text-xs font-serif font-bold flex items-center space-x-1.5 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${snapshotStatus === 'loading' ? 'animate-spin' : ''}`} />
            <span>刷新</span>
          </button>
          <span
            className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
              aiProvider === 'gemini'
                ? 'bg-blue-50 text-blue-700 border-blue-300'
                : aiProvider === 'deepseek'
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-300'
                  : 'bg-stone-100 text-stone-500 border-stone-200'
            }`}
            title="服务端 AI 通道（/api/health.ai）"
          >
            AI 通道：{aiLoading ? '…' : aiProvider === 'gemini' ? 'Gemini' : aiProvider === 'deepseek' ? 'DeepSeek' : '未配置'}
          </span>
        </div>
      </div>

      {snapshot && snapshotStatus === 'ok' ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
            <div className="p-2.5 bg-white border border-stone-200 rounded-lg">
              <div className="text-stone-500 font-mono text-[10px]">语料文章数（全库）</div>
              <div className="text-lg font-serif font-black text-stone-900 font-mono">{snapshot.meta.corpusSize}</div>
            </div>
            <div className="p-2.5 bg-white border border-stone-200 rounded-lg">
              <div className="text-stone-500 font-mono text-[10px]">覆盖分类</div>
              <div className="text-lg font-serif font-black text-stone-900 font-mono">{categoryCount}</div>
            </div>
            <div className="p-2.5 bg-white border border-stone-200 rounded-lg">
              <div className="text-stone-500 font-mono text-[10px]">原文+时间可追溯</div>
              <div className="text-lg font-serif font-black text-stone-900 font-mono">
                {traceableCount}/{totalCorpusCount}
              </div>
            </div>
            <div className="p-2.5 bg-white border border-stone-200 rounded-lg">
              <div className="text-stone-500 font-mono text-[10px]">标签覆盖</div>
              <div className="text-sm font-serif font-bold text-stone-900 leading-snug pt-0.5">
                {snapshot.derived.tagFrequency.length} 个高频标签
              </div>
            </div>
          </div>
          {snapshot.derived.tagFrequency.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-serif font-bold text-stone-600">高频标签 TOP：</span>
              {snapshot.derived.tagFrequency.slice(0, 8).map((t) => (
                <span key={t.tag} className="px-2 py-0.5 bg-white border border-stone-200 rounded-full text-stone-700 font-mono">
                  #{t.tag} ×{t.count}
                </span>
              ))}
            </div>
          )}
          <div className="text-[10px] text-stone-400 font-mono text-right">
            生成于 {new Date(snapshot.meta.generatedAt).toLocaleString('zh-CN')} · 语料口径：{snapshot.meta.corpus}
          </div>
        </div>
      ) : snapshotStatus === 'loading' ? (
        <div className="py-4 text-center text-stone-400 text-xs">正在请求服务端派生快照…</div>
      ) : (
        <div className="py-4 text-center text-stone-400 text-xs">
          无法连接服务端 /api/snapshot。下方面板在无真实语料时会显示空态，不会填充示例数据。
        </div>
      )}
    </div>
  );

  const scenarioSandbox = (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 border-b border-stone-300 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-900 ring-1 ring-amber-300">
            编辑情景假设
          </span>
          <h3 className="font-serif text-base font-black text-stone-950">选择一种情景核对方式</h3>
        </div>
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-stone-300 bg-stone-100 p-1" role="tablist" aria-label="情景区间">
          <button
            type="button"
            role="tab"
            aria-selected={scenarioWorkspace.sandboxPanel === 'supply'}
            onClick={() => selectSandboxPanel('supply')}
            className={`rounded-md px-3 py-1.5 text-xs font-serif font-bold transition-colors ${
              scenarioWorkspace.sandboxPanel === 'supply'
                ? 'bg-stone-900 text-white'
                : 'text-stone-600 hover:bg-white'
            }`}
          >
            断供模拟
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scenarioWorkspace.sandboxPanel === 'competitor'}
            onClick={() => selectSandboxPanel('competitor')}
            className={`rounded-md px-3 py-1.5 text-xs font-serif font-bold transition-colors ${
              scenarioWorkspace.sandboxPanel === 'competitor'
                ? 'bg-stone-900 text-white'
                : 'text-stone-600 hover:bg-white'
            }`}
          >
            竞对雷达
          </button>
        </div>
      </div>
      {scenarioWorkspace.sandboxPanel === 'supply' ? (
        <SupplyChainStressSimulator
          articles={recentArticles}
          onSelectArticleTitle={onSelectArticleTitle}
          onOpenArticleById={onOpenArticleById}
          onAssumptionChanged={(scenarioId) => markScenarioUsed('sandbox', `assumption_changed:${scenarioId}`)}
          onEvidenceOpened={(articleId) => handleScenarioEvidenceOpened(articleId, 'sandbox')}
        />
      ) : (
        <CompetitorDynamicRadar
          articles={recentArticles}
          onSelectArticleTitle={onSelectArticleTitle}
          onOpenArticleById={onOpenArticleById}
          onLensSelected={(lensId) => trackScenario('scenario.competitor_lens_selected', { lensId })}
          onEvidenceOpened={(articleId) => {
            markScenarioUsed('sandbox', 'competitor_evidence_opened');
            handleScenarioEvidenceOpened(articleId, 'sandbox');
          }}
        />
      )}
    </div>
  );

  const scenarioNextStep = (
    <div className="flex flex-col gap-3 rounded-xl border-2 border-stone-800 bg-white px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 font-serif text-sm font-black text-stone-950">
          <BookOpenCheck className="h-4 w-4 text-[#E3120B]" />
          回原文形成可核查判断
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-stone-500">
          推演结果不会自动写成结论。已在推演中打开一篇证据后，可回到同一篇原文保存预测或决策。
        </p>
        {scenarioWorkspace.evidenceArticleTitle && (
          <p className="mt-1 truncate font-mono text-[10px] text-stone-600">
            当前依据：{scenarioWorkspace.evidenceArticleTitle}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={startScenarioJudgment}
        disabled={!scenarioWorkspace.evidenceArticleId}
        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-stone-900 px-4 py-2 text-xs font-serif font-bold text-white transition-colors hover:bg-[#E3120B] disabled:cursor-not-allowed disabled:opacity-40"
      >
        {scenarioWorkspace.evidenceArticleId ? '打开已核对原文' : '先从上方打开一篇依据'}
        <ArrowRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  const isCorpusScope = section === 'sources';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 font-sans space-y-8">
      {/* Top Title Banner */}
      <div className="bg-stone-900 text-stone-100 rounded-2xl p-6 sm:p-8 border-2 border-stone-950 shadow-md">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center space-x-2">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
              <span className="text-xs font-mono font-bold text-red-400 uppercase tracking-wider">
                {isCorpusScope ? '来源与实体 · 全库覆盖' : `最近态势 · 近 ${recentDays} 日`}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-serif font-black tracking-tight text-white">
              见微 · 情报中心
            </h1>
            <p className="text-xs sm:text-sm text-stone-300 font-sans max-w-2xl">
              {isCorpusScope
                ? '检查全库来源完整性、实体覆盖和转载结构。这里的统计不随近窗切换。'
                : '从最近一段时间的语料里找信号、看地区，再把值得处理的变化推进到行动与推演。来源检查与当日新闻分别有独立口径。'}
            </p>
            {!isCorpusScope && <div className="flex items-center gap-1.5 pt-1" role="group" aria-label="近窗天数">
              <span className="text-[10px] font-mono text-stone-400 mr-1">切窗</span>
              {HUB_RECENT_DAY_OPTIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setRecentDays(d)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold transition-colors ${
                    recentDays === d
                      ? 'bg-emerald-500 text-stone-950'
                      : 'bg-stone-800 text-stone-300 border border-stone-600 hover:bg-stone-700'
                  }`}
                >
                  {d} 日
                </button>
              ))}
            </div>}
          </div>

          <div className="bg-stone-800/80 p-4 rounded-xl border border-stone-700 space-y-1 shrink-0 text-right">
            <div className="text-xs text-stone-400 font-mono flex items-center justify-end gap-1.5">
              <HubScopeBadge scope={isCorpusScope ? 'corpus' : 'recent'} days={recentDays} />
              {isCorpusScope ? '全库统计' : '最近窗口'}
            </div>
            <div className="text-xl font-serif font-black text-emerald-400 font-mono">
              {isCorpusScope
                ? totalCorpusCount > 0
                  ? `全库 ${totalCorpusCount}`
                  : '暂无语料'
                : snapshotStatus === 'ok'
                  ? recentCount > 0
                    ? `近${recentDays}日 ${recentCount}`
                    : '近窗暂无条目'
                  : '未连接'}
            </div>
            <div className="text-[10px] text-stone-400">
              {isCorpusScope ? '来源、实体与转载均为全库口径' : `全库 ${totalCorpusCount} · 首页看板看当日`}
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-stone-200 pb-2">
        {sections.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => openSection(item.id)}
            aria-pressed={section === item.id}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-serif font-bold whitespace-nowrap transition-colors ${
              section === item.id
                ? 'bg-stone-900 text-white'
                : 'bg-white text-stone-600 border border-stone-300 hover:bg-stone-100'
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge && (
              <span
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] leading-none ${
                  item.badgeTone === 'alert'
                    ? 'bg-[#E3120B] text-white'
                    : section === item.id
                      ? 'bg-stone-700 text-stone-100'
                      : item.badgeTone === 'corpus'
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-stone-100 text-stone-600'
                }`}
              >
                {item.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {earlyAlerts.length > 0 && section !== 'advisor' && (
        <div className="rounded-xl border border-rose-300 bg-rose-50/90 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-950">
          <span>
            <strong>提前复核预警：</strong>近 {recentDays} 日语料中有 {earlyAlerts.length} 条信号命中了你的未到期预测（{earlyAlerts[0].eventTitle}）。
          </span>
          <button
            type="button"
            onClick={() => openSection('advisor')}
            className="px-2.5 py-1 rounded-lg bg-[#E3120B] hover:bg-red-700 text-white font-serif font-bold text-[11px] shrink-0"
          >
            去「做推演」核对 →
          </button>
        </div>
      )}

      <FeatureSummary featureId={sectionFeatureId[section]} compact />

      {section === 'signals' && (
        <>
          <div className="flex flex-col gap-2 text-[11px] text-stone-500">
            <div className="flex items-center gap-2 font-mono">
              <HubScopeBadge scope="recent" days={recentDays} />
              <span>信号面板：跨主题共现 · 24h 到达热力 · 情报密度（恒为近 30 天）</span>
            </div>
            <HubStoryline steps={['看共现候选', '看发布时段热力', '看发布密度曲线']} />
            <p className="leading-relaxed text-stone-500">
              热度演变、话题爆发与情绪时序已收在首页「数据与结构」；本页只看结构信号。共现分是加权统计，不是因果。
              口径：切窗（7/14/30 日）只影响本页「找信号」「看地区」；「查来源」固定全库。到达热力固定 24 小时、密度曲线固定近 30 天，
              全部按<strong className="font-bold text-stone-700">发布时间</strong>，不是采集时间。单次最多载入 500 篇，右上角「全库」来自服务端快照，两者不是同一个数。
            </p>
          </div>

          <CrossEventNexusPanel
            articles={recentArticles}
            crossEvent={snapshot?.derived.crossEvent}
            onSelectArticleTitle={onSelectArticleTitle}
            onOpenArticleById={onOpenArticleById}
            onStartResearch={onStartResearch}
          />

          <SentimentHeatmap24h
            articles={recentArticles}
            arrivalHeat={snapshot?.derived.arrivalHeat}
            onSelectArticleTitle={onSelectArticleTitle}
          />

          <IntelligenceDensityCurve
            articles={recentArticles}
            density={snapshot?.derived.density}
            onSelectArticleTitle={onSelectArticleTitle}
          />
        </>
      )}

      {section === 'sources' && (
        <>
          <div className="flex flex-col gap-2 text-[11px] text-stone-500">
            <div className="flex items-center gap-2 font-mono">
              <HubScopeBadge scope="corpus" />
              <span>来源与实体按全库 / snapshot 派生统计，不随近窗切换</span>
            </div>
            <HubStoryline steps={['先看可追溯', '再看来源冲突', '最后看转载簇']} />
          </div>

          <ProcessingPipelinePanel onOpenArticleById={onOpenArticleById} />

          <DataSourceHealthPanel articles={contextArticles} sourceHealth={snapshot?.derived.sourceHealth} />

          <EntityCoveragePanel articles={contextArticles} />

          <SyndicationPanel articles={contextArticles} onOpenArticleById={onOpenArticleById} />
          <SourceArchivePanel />
        </>
      )}

      {section === 'regions' && (
        <>
          <div className="flex flex-col gap-2 text-[11px] text-stone-500">
            <div className="flex items-center gap-2 font-mono">
              <HubScopeBadge scope="recent" days={recentDays} />
              <span>地缘观察面板随近 {recentDays} 日切窗变化</span>
            </div>
            <HubStoryline steps={['涉事地区', '依赖预警', '盲区与明日盯梢']} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#0284C7]/30 bg-sky-50/70 px-4 sm:px-5 py-3">
            <div className="text-[12px] text-sky-950 leading-relaxed">
              <b className="text-[#0369A1] font-serif">地区维度 · 统计三件套</b>
              <span className="text-sky-800/90"> —— AI 涉事地区标注 / 依赖预警 / 覆盖·去重·近窗趋势。</span>
              <span className="block text-sky-800/90">当日全球地区热点与按地区深潜（主体×矩阵×三级下钻×组合）也在这一层，点右侧进入。</span>
            </div>
            {onGoRegion && (
              <button
                type="button"
                onClick={() => onGoRegion()}
                className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-serif font-bold transition-colors"
              >
                进入地区深潜 →
              </button>
            )}
          </div>

          <MentionRegionAIPanel articles={recentArticles} />

          <RegionDependenceWidget articles={recentArticles} onOpenArticleById={onOpenArticleById} />

          <RegionIntelligencePanel articles={recentArticles} />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
            <TodayBlindspotWidget articles={recentArticles} blindspots={snapshot?.derived.blindspots} onOpenSettings={onOpenSettings} />
            <TomorrowWatchlistWidget
              articles={recentArticles}
              tomorrowWatch={snapshot?.derived.tomorrowWatch}
              predictionContracts={predictionContracts}
              onOpenArticleById={onOpenArticleById}
            />
          </div>
        </>
      )}

      {section === 'advisor' && (
        <>
          <section className="space-y-4 rounded-2xl border-2 border-stone-950 bg-stone-950 p-4 text-stone-100 shadow-md sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-serif text-sm font-black text-white">本次推演任务</span>
                <HubScopeBadge scope="recent" days={recentDays} />
              </div>
              <span className="font-mono text-[10px] text-stone-400">
                {scenarioWorkspace.usedTools.length > 0 ? `已使用 ${scenarioWorkspace.usedTools.length} 种方法` : '尚未开始推演'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="flex items-start gap-2 rounded-lg border border-stone-700 bg-stone-900/80 px-3 py-2.5">
                <FileSearch className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div className="min-w-0">
                  <div className="font-serif text-[11px] font-bold text-stone-200">1 · 核对依据</div>
                  <div className="mt-0.5 truncate font-mono text-[10px] text-stone-400">
                    {scenarioWorkspace.evidenceArticleId
                      ? '已选 1 篇原文'
                      : recentArticles.length > 0
                        ? `${recentArticles.length} 篇可核对`
                        : '当前窗口暂无语料'}
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-2 rounded-lg border border-stone-700 bg-stone-900/80 px-3 py-2.5">
                <GitBranch className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="min-w-0">
                  <div className="font-serif text-[11px] font-bold text-stone-200">2 · 选择方法</div>
                  <div className="mt-0.5 truncate font-mono text-[10px] text-stone-400">
                    {scenarioWorkspace.activeTool === 'playbook'
                      ? '行动模板'
                      : scenarioWorkspace.activeTool === 'advisor'
                        ? 'AI 问询'
                        : scenarioWorkspace.sandboxPanel === 'supply'
                          ? '断供模拟'
                          : '竞对雷达'}
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-2 rounded-lg border border-stone-700 bg-stone-900/80 px-3 py-2.5">
                <BookOpenCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                <div className="min-w-0">
                  <div className="font-serif text-[11px] font-bold text-stone-200">3 · 形成判断</div>
                  <div className="mt-0.5 truncate font-mono text-[10px] text-stone-400">
                    {scenarioWorkspace.evidenceArticleId ? '可回到同一篇原文' : '待选择证据'}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-xl border border-stone-700 bg-stone-900 p-1" role="tablist" aria-label="推演方法">
              <button
                type="button"
                role="tab"
                aria-selected={scenarioWorkspace.activeTool === 'playbook'}
                aria-controls="scenario-tool-panel"
                onClick={() => selectScenarioTool('playbook')}
                className={`inline-flex min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] font-serif font-bold transition-colors sm:text-xs ${
                  scenarioWorkspace.activeTool === 'playbook'
                    ? 'bg-white text-stone-950'
                    : 'text-stone-300 hover:bg-stone-800'
                }`}
              >
                <Layers className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">行动模板</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scenarioWorkspace.activeTool === 'advisor'}
                aria-controls="scenario-tool-panel"
                onClick={() => selectScenarioTool('advisor')}
                className={`inline-flex min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] font-serif font-bold transition-colors sm:text-xs ${
                  scenarioWorkspace.activeTool === 'advisor'
                    ? 'bg-white text-stone-950'
                    : 'text-stone-300 hover:bg-stone-800'
                }`}
              >
                <Bot className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">AI 问询</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scenarioWorkspace.activeTool === 'sandbox'}
                aria-controls="scenario-tool-panel"
                onClick={() => selectScenarioTool('sandbox')}
                className={`inline-flex min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] font-serif font-bold transition-colors sm:text-xs ${
                  scenarioWorkspace.activeTool === 'sandbox'
                    ? 'bg-white text-stone-950'
                    : 'text-stone-300 hover:bg-stone-800'
                }`}
              >
                <GitBranch className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">情景假设</span>
              </button>
            </div>
          </section>

          <div id="scenario-tool-panel" role="tabpanel">
            {scenarioWorkspace.activeTool === 'playbook' && (
              <StrategicActionPlaybook
                selectedPersona={selectedPersona}
                contextArticles={recentArticles}
                onSelectArticleTitle={onSelectArticleTitle}
                onOpenArticleById={onOpenArticleById}
                onOpenTermExplain={onOpenTermExplain}
                onTemplateCopied={(templateIds) => {
                  trackScenario('scenario.template_copied', { templateIds, templateCount: templateIds.length });
                  markScenarioUsed('playbook', 'template_copied');
                }}
                onTemplateCompleted={(templateId) => {
                  trackScenario('scenario.template_completed', { templateId });
                  markScenarioUsed('playbook', 'template_completed');
                }}
                onEvidenceOpened={(articleId) => handleScenarioEvidenceOpened(articleId, 'playbook')}
              />
            )}

            {scenarioWorkspace.activeTool === 'advisor' && (
              <AIStrategicAdvisor
                selectedPersona={selectedPersona}
                contextArticles={recentArticles}
                onSelectArticleTitle={onSelectArticleTitle}
                onOpenArticleById={onOpenArticleById}
                onQuestionAsked={(articleCount, inputMode, questionLength) => {
                  trackScenario('advisor.asked', { articleCount, inputMode, questionLength });
                }}
                onResponseGenerated={(hasAnswer, citationCount) => {
                  trackScenario('advisor.responded', { hasAnswer, citationCount });
                  if (hasAnswer) markScenarioUsed('advisor', 'answer_generated');
                }}
                onEvidenceOpened={(articleId) => {
                  trackScenario('advisor.citation_opened', { articleId });
                  handleScenarioEvidenceOpened(articleId, 'advisor');
                }}
              />
            )}

            {scenarioWorkspace.activeTool === 'sandbox' && scenarioSandbox}
          </div>

          {scenarioNextStep}
        </>
      )}
    </div>
  );
};

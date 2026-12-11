import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  UserPersona,
  UserPersonaId,
  NewsArticle,
  PredictionContract,
  WatchlistItem,
  DecisionPacket,
  FollowedEvent,
} from '../../types';
import { USER_PERSONAS } from '../../data/intelligenceData';
import { formatArticleTime } from '../../utils/articleTime';
import { PredictionCalibrationPanel } from './PredictionCalibrationPanel';
import { SeasonStandingsPanel } from './SeasonStandingsPanel';
import { AarCardBlock } from './AarCardBlock';
import { PostmortemBlock } from './PostmortemBlock';
import { CognitiveBiasRadarPanel } from './CognitiveBiasRadarPanel';
import { ResearchJournalPanel } from './ResearchJournalPanel';
import { ResearchCasesPanel } from '../research/ResearchCasesPanel';
import { EvaluationLabPanel } from './EvaluationLabPanel';
import { KnowledgeBasePanel } from './KnowledgeBasePanel';
import { KnowledgeGraphView } from './KnowledgeGraphView';
import { ButterflyRoundtablePanel } from './ButterflyRoundtablePanel';
import { KnowledgeItem } from '../../types';
import { WatchlistManager } from '../workflow/WatchlistManager';
import { DecisionPacketPanel } from './DecisionPacketPanel';

import { apiFetch } from '../../utils/apiClient';
import { predictionDueInfo } from '../../utils/predictionLedger';
import { decisionDueInfo } from '../../utils/decisionReviewSchedule';
import { formatDateTimeZh } from '../../utils/dateUtils';
import { resolveDecisionCaseTarget, type DecisionCase } from '../../utils/decisionCase';
import { buildEventBundles } from '../../utils/decisionWorkflow';
import { buildJournalInputs } from '../../utils/researchJournal';
import {
  evaluateEarlyFalsificationTriggers,
  type EarlyFalsificationAlert,
} from '../../utils/earlyFalsification';
import { useDecisionCases } from '../../hooks/useDecisionCases';
import { useEscapeClose } from '../../hooks/useEscapeClose';
import { FeatureSummary } from '../common/FeatureSummary';
import type { FeatureSummaryId } from '../../utils/featureSummaries';
import { FOCUS_WORKFLOW } from '../../config/workflowNavigation';
import { LedgerSyncNotice } from './LedgerSyncNotice';
import {
  Radio, 
  UserCheck, 
  Bookmark, 
  Tag, 
  Trash2, 
  ArrowRight, 
  Crosshair,
  Calendar,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Award,
  Sparkles,
  Lock,
  LayoutDashboard,
  FlaskConical,
  BookOpen,
  Network,
  GitMerge,
  ClipboardCheck,
  History,
  Eye,
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
} from 'lucide-react';

export type FocusSection =
  | 'overview'
  | 'butterfly'
  | 'knowledge'
  | 'graph'
  | 'contracts'
  | 'watchlist'
  | 'decisions'
  | 'evaluation';

export type WatchlistPanel = 'objects' | 'events' | 'bookmarks';

function nextSnapshotVersion(): string {
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const time = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
  return `ledger-${date}-${time}`;
}


interface MyFocusViewProps {
  selectedPersona: UserPersona;
  onSelectPersona: (id: UserPersonaId) => void;
  articles: NewsArticle[];
  onOpenAddRadar: () => void;
  followedTags: string[];
  onRemoveTag: (tag: string) => void;
  bookmarkedArticles: NewsArticle[];
  onSelectArticle: (article: NewsArticle) => void;
  /** 打开详情并定位到指定认知分区（评测空态直达预测擂台） */
  onSelectArticleWithTab?: (article: NewsArticle, tab?: import('../../types').CognitiveDetailTab) => void;
  onRemoveBookmark: (articleId: string) => void;
  predictionContracts?: PredictionContract[];
  onResolveContract?: (
    contractId: string,
    actualOutcome: string,
    status: PredictionContract['status'],
    brierScore?: number,
    outcomeSourceUrl?: string,
    reviewer?: string
  ) => Promise<boolean>;
  onReviewContract?: (
    contractId: string,
    reviewer: string,
    decision: 'confirm' | 'dispute',
    notes?: string
  ) => Promise<boolean>;
  onRemoveContract?: (contractId: string) => Promise<boolean>;
  personalNotes: string;
  onPersonalNotesChange: (value: string) => void;
  knowledgeItems?: KnowledgeItem[];
  onAddKnowledge?: (item: KnowledgeItem) => void;
  onUpdateKnowledge?: (id: string, updates: Partial<KnowledgeItem>) => void;
  onRemoveKnowledge?: (id: string) => void;
  onOpenArticleById?: (articleId: string) => void;
  onOpenTermExplain?: (term: string) => void;
  watchlistItems?: WatchlistItem[];
  onAddWatchlist?: (
    draft: Omit<WatchlistItem, 'id' | 'ownerUserId' | 'createdAt' | 'updatedAt'>
  ) => WatchlistItem;
  onUpdateWatchlist?: (id: string, updates: Partial<WatchlistItem>) => void;
  onArchiveWatchlist?: (id: string) => void;
  onOpenChanges?: () => void;
  onOpenNews?: () => void;
  decisionPackets?: DecisionPacket[];
  onRemoveDecisionPacket?: (id: string) => void;
  onUpdateDecisionPacket?: (id: string, updates: Partial<DecisionPacket>) => void;
  onOpenDecisionPacket?: (packetId: string) => void;
  followedEvents?: FollowedEvent[];
  /** 把研究问题的建议词加成监控关注词（由上层打开预填的雷达弹窗） */
  onTrackKeyword?: (keyword: string) => void;
  onOpenFollowedEvent?: (eventId: string) => void;
  onRemoveFollowedEvent?: (eventId: string) => void;
  initialSection?: FocusSection;
  initialWatchlistPanel?: WatchlistPanel;
  onContextChange?: (section: FocusSection, watchlistPanel?: WatchlistPanel) => void;
}


export const MyFocusView: React.FC<MyFocusViewProps> = ({
  selectedPersona,
  onSelectPersona,
  articles,
  onOpenAddRadar,
  followedTags,
  onRemoveTag,
  bookmarkedArticles,
  onSelectArticle,
  onSelectArticleWithTab,
  onRemoveBookmark,
  predictionContracts = [],
  onResolveContract,
  onReviewContract,
  onRemoveContract,
  personalNotes,
  onPersonalNotesChange,
  knowledgeItems = [],
  onAddKnowledge,
  onUpdateKnowledge,
  onRemoveKnowledge,
  onOpenArticleById,
  onOpenTermExplain,
  watchlistItems = [],
  onAddWatchlist,
  onUpdateWatchlist,
  onArchiveWatchlist,
  onOpenChanges,
  onOpenNews,
  decisionPackets = [],
  onRemoveDecisionPacket,
  onUpdateDecisionPacket,
  onOpenDecisionPacket,
  followedEvents = [],
  onTrackKeyword,
  onOpenFollowedEvent,
  onRemoveFollowedEvent,
  initialSection = 'overview',
  initialWatchlistPanel = 'objects',
  onContextChange,
}) => {
  const [section, setSection] = useState<FocusSection>(initialSection);
  const [watchlistPanel, setWatchlistPanel] = useState<WatchlistPanel>(initialWatchlistPanel);
  const [showMoreSections, setShowMoreSections] = useState(false);
  const moreSectionsRef = useRef<HTMLDivElement>(null);
  const [activeCaseKey, setActiveCaseKey] = useState<string | null>(null);
  const [decisionPanelIntent, setDecisionPanelIntent] = useState<{
    packetId: string;
    mode: 'edit' | 'review';
  } | null>(null);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    setWatchlistPanel(initialWatchlistPanel);
  }, [initialWatchlistPanel]);

  // Verification resolving modal/drawer state
  const [resolvingContractId, setResolvingContractId] = useState<string | null>(null);
  // 契约到期微信提醒（复用决策包同一条订阅消息通道）
  const [reminderBusyId, setReminderBusyId] = useState<string | null>(null);
  const [reminderMessages, setReminderMessages] = useState<Record<string, string>>({});
  const [outcomeText, setOutcomeText] = useState<string>('');
  const [outcomeSourceUrl, setOutcomeSourceUrl] = useState<string>('');
  const [reviewerName, setReviewerName] = useState<string>('');
  const [reviewDraft, setReviewDraft] = useState<{ reviewer: string; notes: string }>({ reviewer: '', notes: '' });
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);
  const [snapshotVersion, setSnapshotVersion] = useState(nextSnapshotVersion);
  const [snapshots, setSnapshots] = useState<Array<{ version: string; contractCount: number; reviewCount: number; dataHash: string; createdAt: string }>>([]);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveMessage, setArchiveMessage] = useState('');
  const [resolutionError, setResolutionError] = useState<string>('');
  const [winnerStatus, setWinnerStatus] = useState<PredictionContract['status']>('verified_hit_user');

  const activeContractToResolve = predictionContracts.find(c => c.id === resolvingContractId);
  const closeResolveModal = useCallback(() => {
    setResolvingContractId(null);
    setOutcomeText('');
    setOutcomeSourceUrl('');
    setReviewerName('');
    setResolutionError('');
  }, []);
  useEscapeClose(Boolean(resolvingContractId && activeContractToResolve), closeResolveModal);
  useEscapeClose(showMoreSections, useCallback(() => setShowMoreSections(false), []));

  useEffect(() => {
    if (!showMoreSections) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (moreSectionsRef.current && !moreSectionsRef.current.contains(event.target as Node)) {
        setShowMoreSections(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showMoreSections]);

  const sections: Array<{ id: FocusSection; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: '概览', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'watchlist', label: '关注', icon: <Radio className="w-4 h-4" /> },
    { id: 'contracts', label: '预测', icon: <Crosshair className="w-4 h-4" /> },
    { id: 'decisions', label: '决策与复盘', icon: <ClipboardCheck className="w-4 h-4" /> },
    { id: 'butterfly', label: '个人推演', icon: <GitMerge className="w-4 h-4 text-amber-500" /> },
    { id: 'knowledge', label: '知识库', icon: <BookOpen className="w-4 h-4" /> },
    { id: 'graph', label: '关系图', icon: <Network className="w-4 h-4" /> },
    { id: 'evaluation', label: '质量评测', icon: <FlaskConical className="w-4 h-4" /> },
  ];
  const primarySectionIds: FocusSection[] = ['overview', 'watchlist', 'contracts', 'decisions'];
  const primarySections = sections.filter((item) => primarySectionIds.includes(item.id));
  const secondarySections = sections.filter((item) => !primarySectionIds.includes(item.id));
  const secondaryGroups = [
    {
      label: '研究沉淀',
      ids: ['butterfly', 'knowledge', 'graph'] as FocusSection[],
    },
    {
      label: '质量检查',
      ids: ['evaluation'] as FocusSection[],
    },
  ];
  const activeSecondarySection = secondarySections.find((item) => item.id === section);
  const sectionFeatureId: Record<FocusSection, FeatureSummaryId> = {
    overview: 'focus-overview',
    butterfly: 'focus-butterfly',
    knowledge: 'focus-knowledge',
    graph: 'focus-graph',
    contracts: 'focus-contracts',
    watchlist: 'focus-watchlist',
    decisions: 'focus-decisions',
    evaluation: 'focus-evaluation',
  };



  const contractsWithDue = useMemo(() => {
    const dueRank = { overdue: 0, due_today: 1, due_soon: 2, upcoming: 3, invalid: 4, resolved: 5 } as const;
    return predictionContracts
      .map((contract) => {
        const due = predictionDueInfo(contract.targetVerificationDate, contract.status);
        return { ...contract, dueState: due.state, daysUntilDue: due.daysUntilDue, dueLabel: due.label };
      })
      .sort((a, b) => dueRank[a.dueState] - dueRank[b.dueState]);
  }, [predictionContracts]);
  const dueContractCount = contractsWithDue.filter((contract) =>
    ['overdue', 'due_today', 'due_soon'].includes(contract.dueState)
  ).length;
  const focusBundles = useMemo(
    () => (articles.length > 0 ? buildEventBundles(articles) : []),
    [articles]
  );
  const earlyAlertByContractId = useMemo(() => {
    const map = new Map<string, EarlyFalsificationAlert>();
    if (predictionContracts.length === 0 || focusBundles.length === 0) return map;
    for (const alert of evaluateEarlyFalsificationTriggers(predictionContracts, focusBundles)) {
      if (!map.has(alert.contractId)) map.set(alert.contractId, alert);
    }
    return map;
  }, [predictionContracts, focusBundles]);
  const journalInputs = useMemo(
    () =>
      buildJournalInputs({
        contracts: predictionContracts,
        followedEvents,
        followedTags,
        bundles: focusBundles,
      }),
    [predictionContracts, followedEvents, followedTags, focusBundles]
  );
  const earlyAlertCount = earlyAlertByContractId.size;
  const dueDecisionCount = decisionPackets.filter(
    (packet) => decisionDueInfo(packet).urgent
  ).length;
  const pendingContractCount = predictionContracts.filter(
    (contract) => contract.status === 'pending'
  ).length;
  const activeDecisionCount = decisionPackets.filter(
    (packet) => packet.status === 'draft' || packet.status === 'committed' || packet.status === 'tracking' || packet.status === 'due'
  ).length;
  const { cases: decisionCases, summary: caseSummary, source: caseSource } = useDecisionCases({
    articles,
    watchlists: watchlistItems,
    followedEvents,
    predictionContracts,
    decisionPackets,
    knowledgeItems,
  });
  const priorityCase = decisionCases[0] || null;
  const activeCase = activeCaseKey
    ? decisionCases.find((item) => item.key === activeCaseKey) || null
    : null;

  const openSection = (
    nextSection: FocusSection,
    caseItem?: DecisionCase,
    nextWatchlistPanel?: WatchlistPanel
  ) => {
    setActiveCaseKey(caseItem?.key || null);
    setDecisionPanelIntent(null);
    const resolvedWatchlistPanel = nextSection === 'watchlist'
      ? nextWatchlistPanel || 'objects'
      : undefined;
    if (resolvedWatchlistPanel) setWatchlistPanel(resolvedWatchlistPanel);
    setSection(nextSection);
    setShowMoreSections(false);
    onContextChange?.(nextSection, resolvedWatchlistPanel);
  };

  const openWatchlistPanel = (panel: WatchlistPanel) => {
    openSection('watchlist', undefined, panel);
  };

  const focusedContractIds = useMemo(
    () => new Set((activeCase?.predictionContracts || []).map((contract) => contract.id)),
    [activeCase]
  );
  const orderedContractsWithDue = useMemo(
    () => [...contractsWithDue].sort((left, right) =>
      Number(focusedContractIds.has(right.id)) - Number(focusedContractIds.has(left.id))
    ),
    [contractsWithDue, focusedContractIds]
  );
  const focusStageMetrics: Record<
    (typeof FOCUS_WORKFLOW)[number]['id'],
    { value: number; detail: string; icon: React.ReactNode }
  > = {
    follow: {
      value: watchlistItems.filter((item) => item.status === 'active').length,
      detail: `${followedEvents.length} 个事件`,
      icon: <Eye className="h-4 w-4" />,
    },
    predict: {
      value: pendingContractCount,
      detail: dueContractCount > 0 ? `${dueContractCount} 个到期` : '待验证预测',
      icon: <Crosshair className="h-4 w-4" />,
    },
    decide: {
      value: activeDecisionCount,
      detail: caseSummary.draftDecisions > 0 ? `${caseSummary.draftDecisions} 个待确认` : '已跟踪行动',
      icon: <ClipboardCheck className="h-4 w-4" />,
    },
    review: {
      value: dueDecisionCount,
      detail: caseSummary.reviewed > 0 ? `已复盘 ${caseSummary.reviewed} 案` : '到期提醒',
      icon: <History className="h-4 w-4" />,
    },
  };

  const openCaseAction = (item: DecisionCase) => {
    setActiveCaseKey(item.key);
    const target = resolveDecisionCaseTarget(item);
    if (target?.kind === 'contract') {
      openSection('contracts', item);
      if (target.mode === 'resolve') {
        setResolvingContractId(target.contractId);
        setOutcomeText('');
        setOutcomeSourceUrl('');
        setReviewerName('');
        setResolutionError('');
      }
      return;
    }
    if (target?.kind === 'decision') {
      openSection('decisions', item);
      if (target.mode !== 'focus') {
        setDecisionPanelIntent({ packetId: target.packetId, mode: target.mode });
      }
      return;
    }
    if (target?.kind === 'article') {
      const article = articles.find((candidate) => candidate.id === target.articleId);
      if (article) {
        if (onSelectArticleWithTab) onSelectArticleWithTab(article, 'forecast_arena');
        else onSelectArticle(article);
        return;
      }
      openSection('contracts', item);
      return;
    }
    if (target?.kind === 'event') {
      if (onOpenFollowedEvent) {
        onOpenFollowedEvent(target.eventId);
        return;
      }
      openSection('watchlist', item, 'objects');
      return;
    }
    openSection('watchlist', item, 'objects');
  };

  const loadSnapshots = async () => {
    try {
      const response = await apiFetch('/api/predictions/snapshots');
      const data = await response.json();
      setSnapshots(Array.isArray(data?.snapshots) ? data.snapshots : []);
    } catch {
      setSnapshots([]);
    }
  };

  useEffect(() => {
    if (section === 'contracts') void loadSnapshots();
  }, [section]);

  const exportLedger = async () => {
    setArchiveBusy(true);
    setArchiveMessage('');
    try {
      const response = await apiFetch('/api/predictions/export');
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'export_failed');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `jianwei-prediction-ledger-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setArchiveMessage(`已导出 ${data.summary?.contracts ?? 0} 条契约，哈希 ${String(data.dataHash || '').slice(0, 12)}…`);
    } catch {
      setArchiveMessage('导出失败，本次未生成文件。');
    } finally {
      setArchiveBusy(false);
    }
  };

  const freezeLedger = async () => {
    setArchiveBusy(true);
    setArchiveMessage('');
    try {
      const response = await apiFetch('/api/predictions/freeze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: snapshotVersion.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'freeze_failed');
      setArchiveMessage(`快照 ${data.version} 已冻结，哈希 ${String(data.dataHash || '').slice(0, 12)}…`);
      setSnapshotVersion(nextSnapshotVersion());
      await loadSnapshots();
    } catch (error: any) {
      setArchiveMessage(
        String(error?.message || error).includes('no_prediction_contracts')
          ? '当前没有可冻结的真实契约。'
          : '冻结失败，版本可能已存在。'
      );
    } finally {
      setArchiveBusy(false);
    }
  };

  const handleConfirmResolve = async () => {
    if (!resolvingContractId || !onResolveContract) return;
    const evidence = outcomeText.trim();
    if (evidence.length < 20) {
      setResolutionError('请录入至少 20 个字的实际结果与核验依据。');
      return;
    }
    if (reviewerName.trim().length < 2) {
      setResolutionError('请填写至少 2 个字的独立结果录入人名称。');
      return;
    }
    const sourceUrl = outcomeSourceUrl.trim();
    if (sourceUrl) {
      try {
        const parsed = new URL(sourceUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol');
      } catch {
        setResolutionError('证据链接必须是有效的 HTTP 或 HTTPS 地址。');
        return;
      }
    }
    setResolutionError('');
    // 按实际判定结果计算 AI 侧布莱尔分数 Brier = (P − O)²（AI 命中的 outcome 记 1）
    const contract = predictionContracts.find((c) => c.id === resolvingContractId);
    const aiHit =
      winnerStatus === 'verified_hit_ai' || winnerStatus === 'verified_both_win' ? 1 : 0;
    const aiConf = contract?.aiPred.confidence ?? 50;
    const brier = Math.round((aiConf / 100 - aiHit) ** 2 * 100) / 100;
    const saved = await onResolveContract(
      resolvingContractId,
      evidence,
      winnerStatus,
      brier,
      sourceUrl || undefined,
      reviewerName.trim()
    );
    if (!saved) {
      setResolutionError('结果未能写入服务端存证池，本地记录未修改。');
      return;
    }
    setResolvingContractId(null);
    setOutcomeText('');
    setOutcomeSourceUrl('');
    setReviewerName('');
  };

  const handleReview = async (contractId: string, decision: 'confirm' | 'dispute') => {
    if (!onReviewContract || reviewDraft.reviewer.trim().length < 2) return;
    setReviewBusyId(contractId);
    setResolutionError('');
    const ok = await onReviewContract(
      contractId,
      reviewDraft.reviewer.trim(),
      decision,
      reviewDraft.notes.trim() || undefined
    );
    setReviewBusyId(null);
    if (!ok) {
      setResolutionError('复核记录未写入，可能该复核人已经提交过判断。');
      return;
    }
    setReviewDraft({ reviewer: '', notes: '' });
  };

  // 请求一次契约到期微信提醒：仅在微信小程序内可用，不重复发送
  const requestContractReminder = async (contract: PredictionContract) => {
    const wxApi = (window as any).wx;
    if (!wxApi?.miniProgram?.navigateTo) {
      setReminderMessages((current) => ({ ...current, [contract.id]: '请在微信小程序内开启提醒。' }));
      return;
    }
    setReminderBusyId(contract.id);
    setReminderMessages((current) => ({ ...current, [contract.id]: '' }));
    try {
      const response = await apiFetch('/api/wechat/reminders/handoff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contractId: contract.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.handoff || !data?.templateId) {
        setReminderMessages((current) => ({
          ...current,
          [contract.id]: String(data?.message || data?.error || '微信提醒暂不可用。'),
        }));
        return;
      }
      const url = `/pages/subscribe/subscribe?handoff=${encodeURIComponent(data.handoff)}&templateId=${encodeURIComponent(data.templateId)}`;
      wxApi.miniProgram.navigateTo({
        url,
        fail: () => {
          setReminderMessages((current) => ({ ...current, [contract.id]: '无法打开微信提醒设置页。' }));
        },
      });
    } catch {
      setReminderMessages((current) => ({ ...current, [contract.id]: '微信提醒请求失败，请稍后重试。' }));
    } finally {
      setReminderBusyId(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 font-sans space-y-8">
      {/* Title */}
      <div className="border-b-2 border-stone-900 pb-4">
        <div className="flex items-center space-x-2 text-xs font-serif font-bold text-emerald-700 uppercase tracking-wider mb-1">
          <Radio className="w-4 h-4 text-emerald-600" />
          <span>做判断 · 判断工作台</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-serif font-black text-stone-950 tracking-tight">
          从关注到预测，再到决策与复盘
        </h1>
        <p className="text-xs sm:text-sm text-stone-600 font-sans mt-1">
          围绕重要事件形成可证伪判断，记录行动，并在到期后核对结果。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-b border-stone-200 pb-2">
        {primarySections.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => (
              item.id === 'watchlist'
                ? openWatchlistPanel('objects')
                : openSection(item.id)
            )}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-serif font-bold whitespace-nowrap transition-colors ${
              section === item.id
                ? 'bg-stone-900 text-white'
                : 'bg-white text-stone-600 border border-stone-300 hover:bg-stone-100'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
        <div ref={moreSectionsRef} className="relative ml-auto">
          <button
            type="button"
            onClick={() => setShowMoreSections((visible) => !visible)}
            aria-expanded={showMoreSections}
            aria-haspopup="menu"
            aria-current={activeSecondarySection ? 'page' : undefined}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-serif font-bold whitespace-nowrap transition-colors ${
              showMoreSections || activeSecondarySection
                ? 'bg-stone-900 text-white'
                : 'bg-white text-stone-600 border border-stone-300 hover:bg-stone-100'
            }`}
          >
            <MoreHorizontal className="w-4 h-4" />
            更多
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showMoreSections ? 'rotate-180' : ''}`} />
          </button>

          {showMoreSections && (
            <div
              role="menu"
              aria-label="研究沉淀与质量检查"
              className="absolute right-0 z-30 mt-1.5 w-60 rounded-xl border-2 border-stone-900 bg-[#FAF8F5] p-1.5 shadow-xl"
            >
              {secondaryGroups.map((group, groupIndex) => (
                <div
                  key={group.label}
                  className={groupIndex > 0 ? 'mt-1 border-t border-stone-200 pt-1' : ''}
                >
                  <div className="px-3 py-1 text-[10px] font-mono font-bold uppercase tracking-wider text-stone-400">
                    {group.label}
                  </div>
                  {secondarySections
                    .filter((item) => group.ids.includes(item.id))
                    .map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        onClick={() => openSection(item.id)}
                        className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-serif font-bold transition-colors ${
                          section === item.id
                            ? 'bg-stone-900 text-white'
                            : 'text-stone-700 hover:bg-stone-100'
                        }`}
                      >
                        {item.icon}
                        {item.label}
                      </button>
                    ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <FeatureSummary featureId={sectionFeatureId[section]} compact />

      {/* 研究空间：从情报中心「开始研究」带过来的问题、证据和未知项 */}
      <ResearchCasesPanel
        onOpenEvent={onOpenFollowedEvent}
        onOpenArticleById={onOpenArticleById}
        onWriteJudgment={() => openSection('contracts')}
      />

      {activeCase && (section === 'contracts' || section === 'decisions') && (
        <section className="flex flex-col gap-3 rounded-xl border-2 border-red-200 bg-red-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-[#E3120B] px-1.5 py-0.5 text-[10px] font-mono font-bold text-white">当前案件</span>
              <span className="rounded border border-stone-200 bg-white px-1.5 py-0.5 text-[10px] font-mono font-bold text-stone-600">
                {activeCase.stageLabel}
              </span>
            </div>
            <p className="mt-1 line-clamp-2 text-sm font-serif font-bold text-stone-950">{activeCase.title}</p>
            <p className="mt-0.5 text-[11px] text-stone-600">{activeCase.reason}</p>
          </div>
          <button
            type="button"
            onClick={() => setActiveCaseKey(null)}
            className="shrink-0 self-start rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-[11px] font-serif font-bold text-stone-700 hover:border-stone-900 sm:self-auto"
          >
            查看全部
          </button>
        </section>
      )}

      {section === 'overview' && (
      <>
      <section className="border-2 border-stone-800 rounded-xl bg-white overflow-hidden shadow-xs">
        <div className="flex flex-col gap-3 border-b border-stone-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <GitMerge className="h-5 w-5 text-[#E3120B]" />
              <h3 className="text-base font-serif font-black text-stone-950">判断链路</h3>
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-mono font-bold ${
                caseSource === 'server'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-800'
              }`}>
                {caseSource === 'server' ? '服务端已核对' : '本地即时'}
              </span>
            </div>
            <p className="mt-1 text-xs text-stone-500">先看当前卡在哪一步，再进入对应工作区处理。</p>
          </div>
          {priorityCase && (
            <button
              type="button"
              onClick={() => openCaseAction(priorityCase)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#E3120B] px-3.5 py-2 text-xs font-serif font-bold text-white hover:bg-red-700"
            >
              {priorityCase.nextActionLabel}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 border-b border-stone-200">
          {FOCUS_WORKFLOW.map((stage, index) => {
            const metric = focusStageMetrics[stage.id];
            return (
            <button
              key={stage.id}
              type="button"
              onClick={() => openSection(stage.section)}
              className={`px-4 py-3.5 text-left hover:bg-stone-50 ${index % 2 === 1 ? 'border-l border-stone-200' : ''} ${index >= 2 ? 'border-t border-stone-200 lg:border-t-0' : ''} ${index > 0 ? 'lg:border-l lg:border-stone-200' : ''}`}
            >
              <div className="flex items-center justify-between text-stone-500">
                <span className="flex items-center gap-1.5 text-[10px] font-mono">{stage.step} {metric.icon}</span>
                <ChevronRight className="h-3.5 w-3.5 text-stone-300" />
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="text-xs font-serif font-bold text-stone-700">{stage.label}</span>
                <span className="text-xl font-mono font-black text-stone-950">{metric.value}</span>
              </div>
              <p className="mt-0.5 truncate text-[10px] text-stone-400">{metric.detail}</p>
            </button>
            );
          })}
        </div>

        {decisionCases.length === 0 ? (
          <div className="flex flex-col gap-3 px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-serif font-bold text-stone-900">先从一个今天值得判断的新闻开始</p>
              <p className="mt-1 text-xs text-stone-500">打开一篇新闻核对事实，关注后续事件，再决定是否形成预测或决策。</p>
            </div>
            <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
              {onOpenNews && (
                <button
                  type="button"
                  onClick={onOpenNews}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#E3120B] px-3 py-2 text-xs font-serif font-bold text-white hover:bg-red-700"
                >
                  先看今日新闻
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => openSection('watchlist')}
                className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-serif font-bold text-stone-800 hover:bg-stone-50"
              >
                直接建立关注
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-stone-200">
            {decisionCases.slice(0, 4).map((item) => (
              <div key={item.key} className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-mono font-bold ${
                      item.dueDecisionCount + item.dueContractCount > 0
                        ? 'bg-red-100 text-red-800'
                        : item.stage === 'reviewed'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-stone-100 text-stone-700'
                    }`}>
                      {item.stageLabel}
                    </span>
                    <span className="text-[10px] text-stone-400">{item.reason}</span>
                  </div>
                  <p className="mt-1 truncate text-sm font-serif font-bold text-stone-900">{item.title}</p>
                  <p className="mt-0.5 text-[10px] text-stone-500">
                    {item.predictionContracts.length} 个预测 · {item.decisionPackets.length} 个决策 · {item.knowledgeItemCount} 条知识
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openCaseAction(item)}
                  className="shrink-0 self-start rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-[11px] font-serif font-bold text-stone-800 hover:border-stone-900 sm:self-auto"
                >
                  {item.nextActionLabel}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 工作台配置与长期笔记不参与当前判断任务，默认收起。 */}
      <details className="group bg-white border border-stone-300 rounded-xl shadow-xs">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
          <span className="flex min-w-0 items-center gap-2">
            <UserCheck className="w-4 h-4 shrink-0 text-[#E3120B]" />
            <span className="min-w-0">
              <span className="block text-sm font-serif font-bold text-stone-950">工作台设置与个人备忘</span>
              <span className="block truncate text-[11px] text-stone-500">调整判断视角，或记录不进入契约的临时行动线索</span>
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <span className="rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-mono font-bold text-red-700">
              {selectedPersona.name}
            </span>
            <ChevronDown className="h-4 w-4 text-stone-400 transition-transform group-open:rotate-180" />
          </span>
        </summary>

        <div className="space-y-5 border-t border-stone-200 p-4">
          <div>
            <p className="text-xs font-serif font-bold text-stone-800">主视角透镜</p>
            <p className="mt-0.5 text-[11px] text-stone-500">切换身份会调整全站影响判断的侧重点。</p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {USER_PERSONAS.map((p) => {
                const isSelected = selectedPersona.id === p.id;
                return (
                  <button
                    type="button"
                    key={p.id}
                    onClick={() => onSelectPersona(p.id)}
                    className={`w-full rounded-lg border p-3 text-left transition-all ${
                      isSelected
                        ? 'bg-stone-900 text-white border-stone-900 shadow-sm'
                        : 'bg-stone-50 text-stone-900 border-stone-200 hover:border-stone-400'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <h4 className="text-xs font-serif font-bold">{p.name}</h4>
                      {isSelected && (
                        <span className="rounded bg-red-600 px-1.5 py-0.5 font-mono text-[9px] text-white">已激活</span>
                      )}
                    </div>
                    <p className={`text-[11px] leading-relaxed ${isSelected ? 'text-stone-300' : 'text-stone-600'}`}>
                      {p.tagline}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block space-y-1.5 border-t border-stone-200 pt-4">
            <span className="text-xs font-serif font-bold text-stone-800">个人行动备忘</span>
            <textarea
              value={personalNotes}
              onChange={(e) => onPersonalNotesChange(e.target.value)}
              rows={4}
              className="w-full rounded-lg border border-stone-300 bg-[#FAF8F5] p-3 text-xs leading-relaxed text-stone-900 focus:outline-hidden focus:border-stone-900"
              placeholder="记录待办、核验线索或临时决策笔记..."
            />
            <span className="block text-right text-[10px] text-stone-400">自动保存在本机浏览器</span>
          </label>
        </div>
      </details>
      </>
      )}

      {section === 'contracts' && (
      <>
      {/* 2. 人机前瞻预测与验证契约池 (Forecast Contracts Arena) */}
      <div className="bg-stone-950 text-stone-100 border-2 border-stone-900 rounded-2xl p-6 sm:p-8 space-y-6 shadow-md">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-800 pb-4">
          <div className="flex items-center space-x-2.5">
            <Crosshair className="w-5 h-5 text-[#E3120B]" />
            <div>
              <h3 className="text-base sm:text-lg font-serif font-bold text-white">
                人机前瞻预测契约与验证档案 ({predictionContracts.length})
              </h3>
              <p className="text-xs text-stone-400">
                只回答“这个可证伪命题届时是否成立”。在约定日期核对事实与布莱尔分数；它不记录你采取了什么行动。
              </p>
            </div>
          </div>
          <div className="text-xs font-mono bg-stone-900 px-3 py-1.5 rounded-lg border border-stone-800 text-amber-400 shrink-0">
            {dueContractCount > 0 ? `${dueContractCount} 条待验证` : '暂无到期待办'}
          </div>
        </div>

        {/* 账本存证状态：只在有问题时出现 */}
        <LedgerSyncNotice className="border-stone-700 bg-stone-900/80 text-stone-100" />

        {predictionContracts.length > 0 && (
        <div className="rounded-xl border border-stone-800 bg-stone-900/80 p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void exportLedger()}
              disabled={archiveBusy}
              className="px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-white disabled:opacity-40 text-stone-900 text-[11px] font-serif font-bold"
            >
              导出 JSON
            </button>
            <input
              value={snapshotVersion}
              onChange={(event) => setSnapshotVersion(event.target.value)}
              placeholder="快照版本"
              className="px-2.5 py-1.5 rounded-lg bg-stone-950 border border-stone-700 text-[11px] font-mono text-stone-100"
            />
            <button
              type="button"
              onClick={() => void freezeLedger()}
              disabled={archiveBusy || predictionContracts.length === 0}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-stone-950 text-[11px] font-serif font-bold"
            >
              冻结快照
            </button>
          </div>
          {archiveMessage && <div className="text-[10px] text-stone-400">{archiveMessage}</div>}
          {snapshots.length > 0 && (
            <div className="space-y-1">
              {snapshots.slice(0, 4).map((snapshot) => (
                <div key={snapshot.version} className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-stone-400">
                  <span>{snapshot.version} · {snapshot.contractCount} 契约 · {snapshot.reviewCount} 复核</span>
                  <span>{snapshot.dataHash.slice(0, 12)}…</span>
                </div>
              ))}
            </div>
          )}
        </div>
        )}

        {dueContractCount > 0 && (
          <div className="rounded-lg border border-amber-700/60 bg-amber-950/30 px-3 py-2 text-[11px] text-amber-200">
            有 {dueContractCount} 条预测已进入到期提醒范围。系统只标记待办，不会自动填写结果或改变契约状态。
          </div>
        )}
        {earlyAlertCount > 0 && (
          <div className="rounded-lg border border-rose-700/70 bg-rose-950/35 px-3 py-2 text-[11px] text-rose-200 flex items-center justify-between gap-2">
            <span>
              提前复核预警（Live Falsification）：有 {earlyAlertCount} 条未到期预测触发了证据冲突、公开澄清或预设证伪指标，建议优先核对。
            </span>
          </div>
        )}

        {predictionContracts.length > 0 && (
          <>
            <ResearchJournalPanel
              contracts={predictionContracts}
              inputs={journalInputs}
              onOpenEvent={(eventId) => onOpenFollowedEvent?.(eventId)}
              onTrackKeyword={onTrackKeyword}
            />
            <SeasonStandingsPanel contracts={predictionContracts} />
            <CognitiveBiasRadarPanel contracts={predictionContracts} />
            <PredictionCalibrationPanel contracts={predictionContracts} />
          </>
        )}


        {predictionContracts.length === 0 ? (
          <div className="rounded-xl border border-stone-800 bg-stone-900/70 px-5 py-8 text-center font-sans">
            <Crosshair className="mx-auto h-6 w-6 text-stone-500" />
            <p className="mt-3 text-sm font-serif font-bold text-stone-200">还没有可验证的预测</p>
            <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-stone-500">
              从一篇新闻进入「推演与预测」，写清命题、概率和验证日期，系统才能在到期时帮你核对。
            </p>
            {onOpenNews && (
              <button
                type="button"
                onClick={onOpenNews}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#E3120B] px-4 py-2 text-xs font-serif font-bold text-white hover:bg-red-700"
              >
                去今日新闻选一篇
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {orderedContractsWithDue.map((contract) => {
              const isResolved = contract.status !== 'pending';
              // 逾期/今日到期：置顶并高亮，仅标记待办，不改变契约状态
              const isPinned = !isResolved && (contract.dueState === 'overdue' || contract.dueState === 'due_today');
              const isCaseTarget = focusedContractIds.has(contract.id);
              const earlyAlert = !isResolved ? earlyAlertByContractId.get(contract.id) : undefined;
              return (
                <div
                  key={contract.id}
                  className={`p-5 rounded-xl border-2 transition-all space-y-4 ${
                    isCaseTarget
                      ? 'bg-stone-900 border-red-500 ring-2 ring-red-500/40'
                      : isResolved
                      ? 'bg-stone-900/90 border-stone-800'
                      : earlyAlert
                        ? 'bg-stone-900 border-rose-500/80 ring-2 ring-rose-500/30'
                      : isPinned
                        ? 'bg-stone-900 border-amber-600 ring-2 ring-amber-500/40'
                        : 'bg-stone-900 border-stone-700 hover:border-stone-600'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-stone-800 pb-3">
                    <div className="space-y-1">
                      <div className="flex items-center space-x-2 text-xs">
                        <span className="px-2 py-0.5 bg-red-600 text-white font-mono font-bold rounded text-[10px]">
                          {contract.articleCategory}
                        </span>
                        <span className="text-stone-400 font-mono text-[11px]">
                          立论于 {contract.createdAt}
                        </span>
                        {contract.dataCutoffAt && (
                          <>
                            <span className="text-stone-600">·</span>
                            <span className="text-stone-500 font-mono text-[11px]">
                              数据截止 {contract.dataCutoffAt.slice(0, 10)}
                            </span>
                          </>
                        )}
                        <span className="text-stone-600">·</span>
                        <span className="text-amber-400 font-mono text-[11px] font-bold flex items-center space-x-1">
                          <Calendar className="w-3.5 h-3.5" />
                          <span>约定检验日：{contract.targetVerificationDate}</span>
                        </span>
                        <span className={`px-2 py-0.5 rounded font-mono text-[10px] ${
                          contract.dueState === 'overdue'
                            ? 'bg-red-950 text-red-300 border border-red-800'
                            : contract.dueState === 'due_today'
                              ? 'bg-amber-950 text-amber-300 border border-amber-800'
                              : contract.dueState === 'due_soon'
                                ? 'bg-sky-950 text-sky-300 border border-sky-800'
                                : 'bg-stone-900 text-stone-400 border border-stone-700'
                        }`}>
                          {contract.dueLabel}
                        </span>
                        {isPinned && (
                          <span className="px-2 py-0.5 rounded bg-amber-500 text-stone-950 font-mono text-[10px] font-bold">
                            置顶提醒
                          </span>
                        )}
                        {earlyAlert && (
                          <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-mono text-[10px] font-bold animate-pulse">
                            {earlyAlert.triggerKind === 'event_conflict'
                              ? '冲突预警'
                              : earlyAlert.triggerKind === 'correction_issued'
                                ? '澄清预警'
                                : '证伪指标命中'}
                          </span>
                        )}
                        {isCaseTarget && (
                          <span className="px-2 py-0.5 rounded bg-red-600 text-white font-mono text-[10px] font-bold">
                            当前案件
                          </span>
                        )}
                      </div>
                      <h4 className="font-serif font-bold text-sm sm:text-base text-white">
                        {contract.question}
                      </h4>
                      <p className="text-xs text-stone-400">
                        关联新闻：《{contract.articleTitle}》
                      </p>
                      {earlyAlert && (
                        <div className="mt-1.5 rounded-lg border border-rose-700/60 bg-rose-950/40 px-2.5 py-1.5 text-[11px] text-rose-200 flex flex-wrap items-center justify-between gap-2">
                          <span>{earlyAlert.reason}</span>
                          {onOpenFollowedEvent && (
                            <button
                              type="button"
                              onClick={() => onOpenFollowedEvent(earlyAlert.eventId)}
                              className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-mono text-[10px] font-bold shrink-0"
                            >
                              查看触发事件 →
                            </button>
                          )}
                        </div>
                      )}
                      <p className={`text-[10px] font-mono ${
                        contract.ledger === 'server' && contract.integrityValid
                          ? 'text-emerald-400'
                          : 'text-amber-400'
                      }`}>
                        {contract.ledger === 'server' && contract.integrityValid
                          ? `服务端存证 ${contract.integrityHash?.slice(0, 12) || ''}`
                          : '未通过服务端完整性校验，不进入校准统计'}
                      </p>
                    </div>

                    <div className="shrink-0 flex items-center space-x-2 self-start sm:self-auto">
                      {!isResolved ? (
                        <div className="flex flex-col items-end gap-1">
                          <div className="flex items-center space-x-2">
                            <button
                              onClick={() => {
                                setResolvingContractId(contract.id);
                                setOutcomeText('');
                                setOutcomeSourceUrl('');
                                setReviewerName('');
                                setResolutionError('');
                              }}
                              className="px-3.5 py-1.5 bg-[#E3120B] hover:bg-red-700 text-white rounded-lg text-xs font-serif font-bold transition-colors flex items-center space-x-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>提前录入实际结果验证</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void requestContractReminder(contract)}
                              disabled={reminderBusyId === contract.id}
                              className="px-3 py-1.5 border border-teal-700 bg-teal-950/60 text-teal-300 hover:bg-teal-900 rounded-lg text-xs font-serif font-bold transition-colors disabled:opacity-50"
                              title="通过既有微信订阅消息通道，在契约到期日提醒一次"
                            >
                              {reminderBusyId === contract.id ? '请求中…' : '微信到期提醒'}
                            </button>
                          </div>
                          {reminderMessages[contract.id] && (
                            <p className="text-[10px] text-amber-400 text-right">{reminderMessages[contract.id]}</p>
                          )}
                        </div>
                      ) : (
                        <span className="px-3 py-1 bg-emerald-950 text-emerald-400 border border-emerald-800 rounded-lg text-xs font-mono font-bold flex items-center space-x-1">
                          <Award className="w-3.5 h-3.5" />
                          <span>已完成事实回测</span>
                        </span>
                      )}

                      {onRemoveContract && !isResolved && (
                        <button
                          onClick={async () => {
                            const removed = await onRemoveContract(contract.id);
                            if (!removed) setResolutionError('已解决的契约不可删除；待处理契约也需先连接服务端。');
                          }}
                          className="p-1.5 text-stone-500 hover:text-red-400 transition-colors"
                          title="删除契约"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Dual Grid: User Prediction vs AI Prediction */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3.5 bg-stone-950 rounded-lg border border-stone-800 space-y-1.5">
                      <div className="flex items-center justify-between text-stone-400 font-mono text-[10px]">
                        <span>您的独立研判 (User)</span>
                        <span className="text-[#E3120B] font-bold text-xs">
                          主观概率 {contract.userPred.confidence}%
                        </span>
                      </div>
                      <div className="font-serif font-bold text-white">
                        {contract.userPred.directionText}
                      </div>
                      <div className="text-stone-400 text-[11px] font-sans">
                        前提：{contract.userPred.premises.join('；') || '未填写'}
                      </div>
                    </div>

                    <div className="p-3.5 bg-stone-950 rounded-lg border border-stone-800 space-y-1.5">
                      <div className="flex items-center justify-between text-stone-400 font-mono text-[10px]">
                        <span className="truncate max-w-[200px]">AI 对抗研判 ({contract.aiPred.modelName.split(' ')[0] || 'AI'})</span>
                        <span className="text-amber-400 font-bold text-xs">
                          模型估计 {contract.aiPred.confidence}%
                        </span>
                      </div>
                      <div className="font-serif font-bold text-amber-200">
                        {contract.aiPred.directionText}
                      </div>
                      <div className="text-stone-400 text-[11px] font-sans line-clamp-1">
                        {contract.aiPred.verdict}
                      </div>
                    </div>
                  </div>

                  {/* Resolved Result Box if Verified */}
                  {isResolved && (
                    <div className="p-3.5 bg-emerald-950/40 border border-emerald-800/80 rounded-lg space-y-1.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-serif font-bold text-emerald-400 flex items-center space-x-1.5">
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>回测裁决：{contract.actualOutcome}</span>
                        </span>
                        {contract.brierScore !== undefined && (
                          <span className="font-mono text-emerald-300 text-[11px]">
                            布莱尔分数 (Brier Score): {contract.brierScore} · 单次样本，不代表长期校准
                          </span>
                        )}
                      </div>
                      {contract.reflectionNotes && (
                        <p className="text-stone-300 font-sans">
                          {contract.reflectionNotes}
                        </p>
                      )}
                      {contract.outcomeEvidence && (
                        <p className="text-stone-300 font-sans">
                          证据：{contract.outcomeEvidence}
                        </p>
                      )}
                      {contract.outcomeSourceUrl && (
                        <a
                          href={contract.outcomeSourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex text-[11px] text-sky-300 hover:text-sky-200 underline"
                        >
                          打开回测证据来源
                        </a>
                      )}
                      <div className="pt-2 border-t border-emerald-900 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[10px] text-stone-400">
                            独立复核 {contract.reviewCount || 0} 人
                          </span>
                          <span className={`font-mono text-[10px] ${
                            contract.reviewStatus === 'confirmed'
                              ? 'text-emerald-300'
                              : contract.reviewStatus === 'disputed'
                                ? 'text-red-300'
                                : 'text-amber-300'
                          }`}>
                            {contract.reviewStatus === 'confirmed'
                              ? '双人确认'
                              : contract.reviewStatus === 'disputed'
                                ? '存在复核分歧'
                                : '待第二位复核'}
                          </span>
                        </div>
                        {Array.isArray(contract.outcomeReviews) && contract.outcomeReviews.map((review) => (
                          <div key={`${review.reviewer}-${review.createdAt}`} className="text-[10px] text-stone-400">
                            {review.reviewer} · {review.decision === 'confirm' ? '确认结果' : '提出分歧'}
                            {review.integrityValid ? '' : ' · 完整性异常'}
                            {review.notes ? ` · ${review.notes}` : ''}
                          </div>
                        ))}
                        {contract.reviewStatus !== 'confirmed' && onReviewContract && (
                          <div className="space-y-1.5">
                            <div className="flex flex-col sm:flex-row gap-1.5">
                              <input
                                value={reviewDraft.reviewer}
                                onChange={(e) => setReviewDraft((draft) => ({ ...draft, reviewer: e.target.value }))}
                                placeholder="第二位复核人"
                                className="flex-1 px-2.5 py-1.5 bg-stone-950 border border-stone-700 rounded-lg text-[11px] text-stone-100"
                              />
                              <input
                                value={reviewDraft.notes}
                                onChange={(e) => setReviewDraft((draft) => ({ ...draft, notes: e.target.value }))}
                                placeholder="复核意见（可选）"
                                className="flex-1 px-2.5 py-1.5 bg-stone-950 border border-stone-700 rounded-lg text-[11px] text-stone-100"
                              />
                            </div>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                disabled={reviewBusyId === contract.id || reviewDraft.reviewer.trim().length < 2}
                                onClick={() => void handleReview(contract.id, 'confirm')}
                                className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 text-[10px] font-bold text-white"
                              >
                                确认结果
                              </button>
                              <button
                                type="button"
                                disabled={reviewBusyId === contract.id || reviewDraft.reviewer.trim().length < 2}
                                onClick={() => void handleReview(contract.id, 'dispute')}
                                className="px-2.5 py-1 rounded bg-red-800 hover:bg-red-700 disabled:opacity-40 text-[10px] font-bold text-white"
                              >
                                提出分歧
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                      <AarCardBlock contract={contract} />
                      <PostmortemBlock contract={contract} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      </>
      )}

      {/* Resolving Modal if triggered */}
      {resolvingContractId && activeContractToResolve && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/70 p-3 backdrop-blur-xs animate-fade-in sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="prediction-resolve-title"
            className="max-h-[92dvh] w-full max-w-lg space-y-5 overflow-y-auto rounded-2xl border-2 border-stone-700 bg-stone-900 p-4 text-stone-100 shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3 border-b border-stone-800 pb-3">
              <div className="flex min-w-0 items-center space-x-2">
                <Crosshair className="h-5 w-5 shrink-0 text-amber-400" />
                <h4 id="prediction-resolve-title" className="text-sm font-serif font-bold text-white sm:text-base">
                  录入事实结果 · 人机裁决核验
                </h4>
              </div>
              <button
                onClick={closeResolveModal}
                className="shrink-0 rounded-lg px-2 py-1 text-xs font-mono text-stone-400 hover:bg-stone-800 hover:text-white"
              >
                ✕ 关闭
              </button>
            </div>

            <div className="space-y-1.5 text-xs">
              <span className="text-stone-400 font-mono">命题：</span>
              <p className="text-stone-200 font-serif font-bold">{activeContractToResolve.question}</p>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-serif font-bold text-stone-300">
                实际客观发生的结果与依据：
              </label>
              <textarea
                rows={3}
                value={outcomeText}
                onChange={(e) => setOutcomeText(e.target.value)}
                placeholder="请填写实际发生的结果、核验来源与关键数字；至少 20 个字。"
                className="w-full p-3 bg-stone-950 border border-stone-700 rounded-xl text-xs text-stone-100 focus:outline-hidden focus:border-amber-500"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-serif font-bold text-stone-300">
                证据链接（可选，仅在链接确实支撑判定时填写）：
              </label>
              <input
                type="url"
                value={outcomeSourceUrl}
                onChange={(e) => setOutcomeSourceUrl(e.target.value)}
                placeholder="https://..."
                className="w-full p-3 bg-stone-950 border border-stone-700 rounded-xl text-xs text-stone-100 focus:outline-hidden focus:border-amber-500"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-serif font-bold text-stone-300">
                结果录入人（将作为第一位独立复核人）：
              </label>
              <input
                type="text"
                value={reviewerName}
                onChange={(e) => setReviewerName(e.target.value)}
                placeholder="输入姓名或独立标识"
                className="w-full p-3 bg-stone-950 border border-stone-700 rounded-xl text-xs text-stone-100 focus:outline-hidden focus:border-amber-500"
              />
            </div>

            {resolutionError && (
              <p className="text-[11px] text-red-300">{resolutionError}</p>
            )}

            <div className="space-y-2">
              <label className="text-xs font-serif font-bold text-stone-300">
                裁决判定结果：
              </label>
              <div className="grid grid-cols-1 gap-2 text-xs font-serif sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setWinnerStatus('verified_hit_user')}
                  className={`p-2.5 rounded-lg border text-left transition-all ${
                    winnerStatus === 'verified_hit_user'
                      ? 'bg-emerald-900/80 border-emerald-500 text-white'
                      : 'bg-stone-950 border-stone-800 text-stone-400'
                  }`}
                >
                  <div className="font-bold">用户预测胜出</div>
                  <div className="text-[10px] opacity-75">您的判断更贴合客观事实</div>
                </button>

                <button
                  type="button"
                  onClick={() => setWinnerStatus('verified_hit_ai')}
                  className={`p-2.5 rounded-lg border text-left transition-all ${
                    winnerStatus === 'verified_hit_ai'
                      ? 'bg-amber-900/80 border-amber-500 text-white'
                      : 'bg-stone-950 border-stone-800 text-stone-400'
                  }`}
                >
                  <div className="font-bold">AI 预测胜出</div>
                  <div className="text-[10px] opacity-75">模型方向与可证伪依据更贴合结果</div>
                </button>

                <button
                  type="button"
                  onClick={() => setWinnerStatus('verified_both_win')}
                  className={`p-2.5 rounded-lg border text-left transition-all ${
                    winnerStatus === 'verified_both_win'
                      ? 'bg-sky-900/80 border-sky-500 text-white'
                      : 'bg-stone-950 border-stone-800 text-stone-400'
                  }`}
                >
                  <div className="font-bold">双方均命中</div>
                  <div className="text-[10px] opacity-75">用户与 AI 方向一致且正确</div>
                </button>

                <button
                  type="button"
                  onClick={() => setWinnerStatus('verified_both_miss')}
                  className={`p-2.5 rounded-lg border text-left transition-all ${
                    winnerStatus === 'verified_both_miss'
                      ? 'bg-rose-900/80 border-rose-500 text-white'
                      : 'bg-stone-950 border-stone-800 text-stone-400'
                  }`}
                >
                  <div className="font-bold">双方均未命中</div>
                  <div className="text-[10px] opacity-75">预期方向与事实相悖</div>
                </button>
              </div>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-stone-800 pt-3 sm:flex-row sm:items-center sm:justify-end">
              <button
                onClick={closeResolveModal}
                className="rounded-lg px-4 py-2 text-xs font-serif text-stone-400 hover:bg-stone-800 hover:text-white"
              >
                取消
              </button>
              <button
                onClick={handleConfirmResolve}
                disabled={outcomeText.trim().length < 20 || reviewerName.trim().length < 2}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-serif font-bold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                保存回测裁决
              </button>
            </div>
          </div>
        </div>
      )}

      {section === 'decisions' && (
        <DecisionPacketPanel
          packets={decisionPackets}
          watchlists={watchlistItems}
          articles={articles}
          followedEvents={followedEvents}
          onRemove={onRemoveDecisionPacket || (() => undefined)}
          onUpdate={onUpdateDecisionPacket || (() => undefined)}
          onOpenPacket={onOpenDecisionPacket || (() => undefined)}
          onOpenEvent={onOpenFollowedEvent || (() => undefined)}
          onOpenChanges={onOpenChanges}
          focusPacketIds={(activeCase?.decisionPackets || []).map((packet) => packet.id)}
          initialAction={decisionPanelIntent}
          onInitialActionHandled={() => setDecisionPanelIntent(null)}
        />
      )}

      {section === 'evaluation' && (
        <EvaluationLabPanel
          onGoContracts={() => openSection('contracts')}
          articles={articles}
          onOpenContractableArticle={(article) =>
            onSelectArticleWithTab ? onSelectArticleWithTab(article, 'forecast_arena') : onSelectArticle(article)
          }
        />
      )}

      {section === 'watchlist' && (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-stone-300 bg-stone-100 p-1.5" role="tablist" aria-label="关注内容">
          {([
            { id: 'objects', label: '关注对象', count: watchlistItems.filter((item) => item.status === 'active').length, icon: <Radio className="h-3.5 w-3.5" /> },
            { id: 'events', label: '已关注事件', count: followedEvents.length, icon: <Eye className="h-3.5 w-3.5" /> },
            { id: 'bookmarks', label: '收藏文章', count: bookmarkedArticles.length, icon: <Bookmark className="h-3.5 w-3.5" /> },
          ] as const).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={watchlistPanel === item.id}
              onClick={() => openWatchlistPanel(item.id)}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-serif font-bold transition-colors sm:flex-none ${
                watchlistPanel === item.id
                  ? 'bg-stone-900 text-white shadow-xs'
                  : 'bg-transparent text-stone-600 hover:bg-white'
              }`}
            >
              {item.icon}
              {item.label}
              <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                watchlistPanel === item.id ? 'bg-white/15 text-white' : 'bg-white text-stone-500'
              }`}>
                {item.count}
              </span>
            </button>
          ))}
        </div>

        {watchlistPanel === 'objects' && (
          <>
            {onAddWatchlist && onUpdateWatchlist && onArchiveWatchlist ? (
              <WatchlistManager
                items={watchlistItems}
                articles={articles}
                onAdd={onAddWatchlist}
                onUpdate={onUpdateWatchlist}
                onArchive={onArchiveWatchlist}
                onOpenChanges={onOpenChanges || (() => undefined)}
                onOpenQuickAdd={onOpenAddRadar}
              />
            ) : (
              <section className="rounded-xl border border-stone-300 bg-white px-5 py-10 text-center text-xs text-stone-500">
                当前无法加载关注对象管理。
              </section>
            )}
          </>
        )}

        {watchlistPanel === 'events' && (
          <section className="border-2 border-stone-800 rounded-xl bg-white p-5 sm:p-6 space-y-3">
            <div className="flex flex-col gap-2 border-b border-stone-200 pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Eye className="h-5 w-5 text-emerald-700" />
                <div>
                  <h3 className="text-base font-serif font-bold text-stone-950">已关注事件 ({followedEvents.length})</h3>
                  <p className="text-[11px] text-stone-500">单独关注具体事件；有新进展时进入「看变化」。</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenChanges}
                className="inline-flex items-center gap-1.5 self-start rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-[11px] font-serif font-bold text-stone-700 hover:bg-stone-50 sm:self-auto"
              >
                查看变化
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {followedEvents.length === 0 ? (
              <div className="py-8 text-center text-xs text-stone-400">
                暂无单独关注的事件。打开新闻详情或事件证据画布后，可关注具体事件的后续变化。
              </div>
            ) : (
              <div className="divide-y divide-stone-200">
                {followedEvents.map((follow) => (
                  <div key={follow.eventId} className="flex items-center justify-between gap-3 py-3">
                    <button
                      type="button"
                      onClick={() => onOpenFollowedEvent?.(follow.eventId)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="line-clamp-2 text-sm font-serif font-bold text-stone-900 hover:text-[#E3120B]">
                        {follow.title}
                      </p>
                      <p className="mt-1 text-[10px] text-stone-500">
                        {follow.category || '综合'} · 最近更新 {formatDateTimeZh(follow.lastChangedAt, '更新时间未知')}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveFollowedEvent?.(follow.eventId)}
                      className="shrink-0 rounded p-1.5 text-stone-400 hover:bg-red-50 hover:text-red-700"
                      title="取消关注事件"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {watchlistPanel === 'bookmarks' && (
          <div className="bg-white border-2 border-stone-800 rounded-xl p-6 space-y-4 shadow-xs">
            <div className="flex items-center space-x-2 border-b border-stone-200 pb-3">
              <Bookmark className="w-5 h-5 text-amber-500 fill-amber-400" />
              <div>
                <h3 className="text-base font-serif font-bold text-stone-950">
                  收藏的情报档案 ({bookmarkedArticles.length})
                </h3>
                <p className="text-xs text-stone-500">保存供中长期复盘与证据查验的深度拆解报告。</p>
              </div>
            </div>

            {bookmarkedArticles.length === 0 ? (
              <div className="py-8 text-center text-stone-400 text-xs font-sans">
                您暂未收藏任何情报。在阅读首页或详情页时，点击书签图标即可归档。
              </div>
            ) : (
              <div className="space-y-3">
                {bookmarkedArticles.map((art) => (
                  <div
                    key={art.id}
                    className="p-4 bg-stone-50 hover:bg-stone-100 border border-stone-200 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 transition-all"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center space-x-2 text-xs">
                        <span className="font-serif font-bold text-[#E3120B]">{art.category}</span>
                        <span className="text-stone-400 font-mono">{formatArticleTime(art)}</span>
                      </div>
                      <h4 className="font-serif font-bold text-sm text-stone-950">{art.title}</h4>
                      <p className="text-xs text-stone-600 line-clamp-1">{art.oneSentenceVerdict || art.subtitle}</p>
                    </div>

                    <div className="flex items-center space-x-2 self-end sm:self-auto shrink-0">
                      <button
                        onClick={() => onRemoveBookmark(art.id)}
                        className="p-2 text-stone-400 hover:text-red-600 transition-colors"
                        title="移出收藏"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => onSelectArticle(art)}
                        className="px-3.5 py-1.5 bg-stone-900 hover:bg-[#E3120B] text-white text-xs font-serif font-bold rounded-lg flex items-center space-x-1 transition-all"
                      >
                        <span>复盘查验</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {section === 'butterfly' && (
        <ButterflyRoundtablePanel
          knowledgeItems={knowledgeItems}
          bookmarkedArticles={bookmarkedArticles}
          articles={articles}
          onOpenNews={onOpenNews}
          onOpenArticleById={onOpenArticleById}
          onOpenArticleWithTab={onSelectArticleWithTab}
          onOpenTermExplain={onOpenTermExplain}
          onUpdateKnowledge={onUpdateKnowledge}
        />
      )}

      {section === 'knowledge' && (
        <KnowledgeBasePanel
          knowledgeItems={knowledgeItems}
          onAddKnowledge={onAddKnowledge}
          onUpdateKnowledge={onUpdateKnowledge}
          onRemoveKnowledge={onRemoveKnowledge}
          onOpenArticleById={onOpenArticleById}
          onOpenTermExplain={onOpenTermExplain}
        />
      )}

      {section === 'graph' && (
        <KnowledgeGraphView
          knowledgeItems={knowledgeItems}
          onOpenArticleById={onOpenArticleById}
          onOpenTermExplain={onOpenTermExplain}
        />
      )}

    </div>
  );
};

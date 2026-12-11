import React, { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Crosshair,
  Eye,
  ExternalLink,
  FileSearch,
  GitCompare,
  Link2,
  Loader2,
  MessageSquareText,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  DecisionPacket,
  PredictionContract,
  EvidenceRecord,
  FollowedEvent,
  NewsArticle,
  SourceInspectionResult,
  WatchlistItem,
} from '../../types';
import { apiFetch } from '../../utils/apiClient';
import {
  createDecisionPacketDraft,
  suggestWatchlistForEvent,
  type EventBundle,
} from '../../utils/decisionWorkflow';
import { FeatureSummary } from '../common/FeatureSummary';
import { EventVersionDiffPanel } from './EventVersionDiffPanel';
import { EventEnginePanels } from './EventEnginePanels';
import { formatDateZh, formatDateTimeZh } from '../../utils/dateUtils';
import { articleSortTime } from '../../utils/articleTime';
import { logUserActivity } from '../../utils/activityTracker';
import { useEscapeClose } from '../../hooks/useEscapeClose';

interface EventCanvasViewProps {
  bundle: EventBundle | null;
  frozenPacket?: DecisionPacket | null;
  followedEvent?: FollowedEvent | null;
  watchlists: WatchlistItem[];
  onBack: () => void;
  backLabel?: string;
  onOpenArticle: (article: NewsArticle) => void;
  onOpenForecast?: (article: NewsArticle) => void;
  onCreateWatchlist: (draft: Omit<WatchlistItem, 'id' | 'ownerUserId' | 'createdAt' | 'updatedAt'>) => WatchlistItem;
  onSaveDecisionPacket: (packet: DecisionPacket) => void;
  onMarkFollowedEventSeen?: (follow: FollowedEvent) => void;
  onToggleFollow?: () => void;
  /** 用户已有判断（决策包 + 预测契约）：认知成长引擎读取，不额外请求接口 */
  decisionPackets?: DecisionPacket[];
  predictionContracts?: PredictionContract[];
}

type EvidenceFilter = 'all' | 'supports' | 'contradicts' | 'missing';

const VERDICT_LABELS = {
  supported: '证据支持',
  contested: '存在冲突',
  unsupported: '证据不足',
  inference: '模型推断',
  unknown: '待核验',
} as const;

function linesToArray(value: string): string[] {
  return value
    .split(/[\n,，;；]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export const EventCanvasView: React.FC<EventCanvasViewProps> = ({
  bundle,
  frozenPacket,
  followedEvent,
  watchlists,
  onBack,
  backLabel = '返回看变化',
  onOpenArticle,
  onOpenForecast,
  onCreateWatchlist,
  onSaveDecisionPacket,
  onMarkFollowedEventSeen,
  onToggleFollow,
  decisionPackets = [],
  predictionContracts = [],
}) => {
  const [selectedClaimId, setSelectedClaimId] = useState(bundle?.claims[0]?.id || '');
  const [evidenceFilter, setEvidenceFilter] = useState<EvidenceFilter>('all');
  const [sourceChecks, setSourceChecks] = useState<Record<string, {
    loading: boolean;
    result?: SourceInspectionResult;
    error?: string;
  }>>({});
  const [forecastPickerOpen, setForecastPickerOpen] = useState(false);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const [selectedWatchlistId, setSelectedWatchlistId] = useState('');
  const [thesis, setThesis] = useState('');
  const [assumptions, setAssumptions] = useState('');
  const [alternatives, setAlternatives] = useState('');
  const [invalidations, setInvalidations] = useState('');
  const [decisionType, setDecisionType] = useState<DecisionPacket['decisionType']>('observe');
  const [actionCondition, setActionCondition] = useState('');
  const [actionThen, setActionThen] = useState('');
  const [confidence, setConfidence] = useState(50);
  const [reviewAt, setReviewAt] = useState('');
  const [showQuickCreate, setShowQuickCreate] = useState(false);
  const [newWatchlistTitle, setNewWatchlistTitle] = useState('');
  const [createdWatchlist, setCreatedWatchlist] = useState<WatchlistItem | null>(null);
  const closeForecastPicker = useCallback(() => setForecastPickerOpen(false), []);
  const closeDecisionEditor = useCallback(() => setDecisionOpen(false), []);
  useEscapeClose(forecastPickerOpen, closeForecastPicker);
  useEscapeClose(decisionOpen, closeDecisionEditor);

  const activeWatchlists = useMemo(
    () => watchlists.filter((item) => item.status === 'active'),
    [watchlists]
  );

  const relevantWatchlist = useMemo(() => {
    if (!bundle) return null;
    return suggestWatchlistForEvent(activeWatchlists, bundle);
  }, [activeWatchlists, bundle]);
  const availableWatchlists = useMemo(() => {
    if (!createdWatchlist || activeWatchlists.some((item) => item.id === createdWatchlist.id)) {
      return activeWatchlists;
    }
    return [createdWatchlist, ...activeWatchlists];
  }, [activeWatchlists, createdWatchlist]);
  const forecastArticles = useMemo(
    () => [...(bundle?.articles || [])].sort(
      (left, right) => articleSortTime(right) - articleSortTime(left)
    ),
    [bundle]
  );
  const historicalOnly = bundle?.articles.length === 0;
  const resolvedBackLabel = frozenPacket ? '返回决策包' : backLabel;

  if (!bundle) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <FileSearch className="w-10 h-10 text-stone-400 mx-auto" />
        <h1 className="mt-3 text-xl font-serif font-black text-stone-950">
          {frozenPacket ? '决策包不存在或已被删除' : '事件不存在或聚类已变化'}
        </h1>
        <p className="mt-2 text-sm text-stone-500">
          {frozenPacket ? '请返回决策包列表重新选择。' : '请返回来源列表重新打开事件。'}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-5 px-4 py-2 rounded-lg bg-stone-900 text-white text-sm font-serif font-bold inline-flex items-center gap-2"
        >
          <ArrowLeft className="w-4 h-4" />
          {resolvedBackLabel}
        </button>
      </div>
    );
  }

  const openDecisionGate = () => {
    logUserActivity({
      action: 'event.decision_started',
      entityType: 'event',
      entityId: bundle.event.id,
      metadata: {
        title: bundle.event.canonicalTitle,
        articleCount: bundle.articles.length,
        evidenceCount: bundle.evidence.length,
        contradictionCount: bundle.event.delta.contradictions.length,
      },
    });
    const watchlist = relevantWatchlist;
    setSelectedWatchlistId(watchlist?.id || '');
    setThesis(bundle.event.summary);
    setAssumptions((watchlist?.keyAssumptions || []).join('\n'));
    setAlternatives('');
    setInvalidations((watchlist?.invalidationSignals || []).join('\n'));
    setDecisionType('observe');
    setActionCondition('');
    setActionThen('');
    setConfidence(50);
    setReviewAt(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10));
    setNewWatchlistTitle(bundle.event.canonicalTitle);
    setShowQuickCreate(!watchlist);
    setDecisionOpen(true);
  };

  const handleCreateWatchlist = () => {
    const title = newWatchlistTitle.trim();
    if (!title) return;
    const existing = availableWatchlists.find(
      (item) => item.title.trim().toLowerCase() === title.toLowerCase()
    );
    if (existing) {
      setSelectedWatchlistId(existing.id);
      setShowQuickCreate(false);
      return;
    }
    const watchlist = onCreateWatchlist({
      kind: 'theme',
      title,
      aliases: [],
      thesis: bundle.event.summary,
      keyAssumptions: [],
      invalidationSignals: [],
      alertLevel: 'daily',
      status: 'active',
      relatedEntityIds: [],
      relatedArticleIds: [...new Set([...bundle.event.articleIds, ...bundle.articles.map((article) => article.id)])],
    });
    setCreatedWatchlist(watchlist);
    setSelectedWatchlistId(watchlist.id);
    setShowQuickCreate(false);
  };

  const handleCreateDecision = (event: React.FormEvent) => {
    event.preventDefault();
    const watchlist = availableWatchlists.find((item) => item.id === selectedWatchlistId);
    if (!watchlist) return;
    const latestEventVersion = [...(followedEvent?.versions || [])].sort(
      (left, right) => Date.parse(right.capturedAt) - Date.parse(left.capturedAt)
    )[0];
    const draft = createDecisionPacketDraft({
      event: bundle.event,
      claims: bundle.claims,
      evidence: bundle.evidence,
      articles: bundle.articles,
      watchlist,
      sourceEventVersion: latestEventVersion
        ? {
            id: latestEventVersion.id,
            capturedAt: latestEventVersion.capturedAt,
          }
        : {
            capturedAt: followedEvent?.followedAt || bundle.event.lastChangedAt,
          },
    });
    onSaveDecisionPacket({
      ...draft,
      decisionType,
      thesis: thesis.trim() || draft.thesis,
      keyAssumptions: linesToArray(assumptions),
      alternatives: linesToArray(alternatives),
      invalidationSignals: linesToArray(invalidations),
      action: actionThen.trim()
        ? {
            ifCondition: actionCondition.trim(),
            thenAction: actionThen.trim(),
          }
        : undefined,
      confidence,
      reviewAt: reviewAt ? new Date(`${reviewAt}T09:00:00`).toISOString() : draft.reviewAt,
    });
    setDecisionOpen(false);
  };

  const openForecastForArticle = (article: NewsArticle) => {
    if (!onOpenForecast) return;
    logUserActivity({
      action: 'event.forecast_started',
      entityType: 'event',
      entityId: bundle.event.id,
      metadata: {
        title: bundle.event.canonicalTitle,
        articleId: article.id,
        articleTitle: article.title,
        sourceName: article.sourceName,
      },
    });
    setForecastPickerOpen(false);
    onOpenForecast(article);
  };

  const verifyEvidence = async (item: EvidenceRecord) => {
    if (!item.sourceUrl) return;
    setSourceChecks((current) => ({ ...current, [item.id]: { loading: true } }));
    try {
      const response = await apiFetch('/api/source/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: item.sourceUrl, quote: item.quote || '' }),
      });
      const result = await response.json() as SourceInspectionResult;
      setSourceChecks((current) => ({ ...current, [item.id]: { loading: false, result } }));
    } catch {
      setSourceChecks((current) => ({
        ...current,
        [item.id]: { loading: false, error: '核验请求失败' },
      }));
    }
  };

  const selectedClaim = bundle.claims.find((claim) => claim.id === selectedClaimId) || bundle.claims[0];
  const claimEvidence = bundle.evidence.filter((item) => !selectedClaim || item.claimId === selectedClaim.id);
  const filteredClaimEvidence = claimEvidence.filter((item) => {
    if (evidenceFilter === 'all') return true;
    if (evidenceFilter === 'supports') return item.relation === 'supports' || item.relation === 'context';
    return item.relation === evidenceFilter;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5 font-sans">
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div className="min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="text-xs text-stone-500 hover:text-stone-900 inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {resolvedBackLabel}
          </button>
          <h1 className="mt-2 text-2xl sm:text-3xl font-serif font-black text-stone-950 leading-tight">
            {bundle.event.canonicalTitle}
          </h1>
          <p className="mt-2 text-sm text-stone-600 max-w-3xl leading-relaxed">{bundle.event.summary}</p>
        </div>
        <div className="shrink-0 flex flex-col sm:flex-row sm:items-center gap-2">
          {!frozenPacket && onToggleFollow && (
            <button
              type="button"
              onClick={onToggleFollow}
              title={followedEvent ? '取消关注此事件' : '有新进展时在「看变化」中提醒'}
              className={`px-3.5 py-2.5 rounded-xl border text-xs font-serif font-bold flex items-center justify-center gap-2 transition-colors ${
                followedEvent
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                  : 'border-stone-300 bg-white text-stone-800 hover:bg-stone-50'
              }`}
            >
              <Eye className="w-4 h-4" />
              {followedEvent ? '已关注此事件' : '关注此事件'}
            </button>
          )}
          {frozenPacket ? (
            <div className={`rounded-xl border px-4 py-2.5 text-xs ${
              frozenPacket.eventSnapshot
                ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                : 'border-amber-300 bg-amber-50 text-amber-950'
            }`}>
              <span className="font-serif font-bold">
                {frozenPacket.eventSnapshot
                  ? `冻结于 ${formatDateTimeZh(frozenPacket.eventSnapshot.frozenAt)}`
                  : '旧决策包，尚未生成事件快照'}
              </span>
              <span className={`mt-0.5 block text-[10px] ${
                frozenPacket.eventSnapshot ? 'text-emerald-800' : 'text-amber-800'
              }`}>
                {frozenPacket.eventSnapshot
                  ? '此页展示立约时证据，不随当前聚类变化。'
                  : '当前按原事件 ID 查找；再次保存后可升级为不可变快照。'}
              </span>
            </div>
          ) : (
            <>
              {onOpenForecast && (
                <button
                  type="button"
                  onClick={() => {
                    if (forecastArticles.length === 1) {
                      openForecastForArticle(forecastArticles[0]);
                    } else {
                      setForecastPickerOpen(true);
                    }
                  }}
                  disabled={historicalOnly || forecastArticles.length === 0}
                  className="px-4 py-2.5 rounded-xl border border-[#E3120B] bg-white text-[#E3120B] hover:bg-red-50 disabled:opacity-40 text-sm font-serif font-bold flex items-center justify-center gap-2"
                >
                  <Crosshair className="w-4 h-4" />
                  形成预测
                </button>
              )}
              <button
                type="button"
                onClick={openDecisionGate}
                disabled={historicalOnly}
                className="px-4 py-2.5 rounded-xl bg-[#E3120B] hover:bg-red-700 disabled:opacity-40 text-white text-sm font-serif font-bold flex items-center justify-center gap-2"
              >
                <ClipboardCheck className="w-4 h-4" />
                {historicalOnly ? '等待完整语料加载' : '形成决策草稿'}
              </button>
            </>
          )}
        </div>
      </div>

      {followedEvent && !frozenPacket && onMarkFollowedEventSeen && (
        <EventVersionDiffPanel
          follow={followedEvent}
          bundle={bundle}
          onMarkSeen={onMarkFollowedEventSeen}
        />
      )}

      {historicalOnly && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-950">
          当前客户端尚未加载该事件的完整文章和证据，页面展示上次确认的历史基线。切换到完整语料或登录后可重新对比最新进展。
        </section>
      )}

      <FeatureSummary featureId="event-canvas" compact />

      {frozenPacket && (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <p className="text-[10px] font-mono uppercase tracking-wider text-emerald-800">Frozen decision context</p>
          <p className="mt-1 text-sm font-serif font-bold text-emerald-950">{frozenPacket.thesis}</p>
          <p className="mt-1 text-[11px] text-emerald-800">
            主观信心 {frozenPacket.confidence}% · 复盘 {formatDateZh(frozenPacket.reviewAt)} · {frozenPacket.eventSnapshot?.evidence.length ?? frozenPacket.evidenceIds.length} 条证据
          </p>
        </section>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {[
          { label: '独立来源', value: bundle.event.independentSourceCount },
          { label: '支持证据', value: bundle.evidence.filter((item) => item.relation === 'supports').length },
          { label: '相反证据', value: bundle.evidence.filter((item) => item.relation === 'contradicts').length },
          { label: '缺失证据', value: bundle.evidence.filter((item) => item.relation === 'missing' || !item.sourceUrl).length },
        ].map((metric) => (
          <div key={metric.label} className="rounded-xl border border-stone-200 bg-white px-4 py-3">
            <span className="text-[10px] text-stone-400 block">{metric.label}</span>
            <span className="text-xl font-mono font-bold text-stone-950">{metric.value}</span>
          </div>
        ))}
      </div>

      <EventEnginePanels
        bundle={bundle}
        decisionPackets={decisionPackets}
        predictionContracts={predictionContracts}
        onOpenArticle={onOpenArticle}
      />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.05fr)_minmax(22rem,0.95fr)] gap-5 items-start">
        <section className="border-2 border-stone-800 rounded-2xl bg-white overflow-hidden">
          <div className="px-5 py-3.5 border-b border-stone-200 bg-stone-50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageSquareText className="w-4 h-4 text-[#E3120B]" />
              <h2 className="font-serif font-black text-sm text-stone-950">结论与假设</h2>
            </div>
            <span className="text-[10px] text-stone-500">{bundle.claims.length} 条结论</span>
          </div>
          <div className="divide-y divide-stone-200">
            {bundle.claims.length === 0 ? (
              <p className="px-5 py-10 text-center text-xs text-stone-400">当前事件没有可映射的结论文本。</p>
            ) : (
              bundle.claims.map((claim) => {
                const active = selectedClaim?.id === claim.id;
                return (
                  <button
                    key={claim.id}
                    type="button"
                    onClick={() => setSelectedClaimId(claim.id)}
                    className={`w-full text-left px-5 py-4 transition-colors ${active ? 'bg-amber-50/70' : 'hover:bg-stone-50'}`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span className={`mt-0.5 w-2 h-2 rounded-full shrink-0 ${
                        claim.verdict === 'contested'
                          ? 'bg-red-500'
                          : claim.verdict === 'supported'
                            ? 'bg-emerald-500'
                            : 'bg-amber-500'
                      }`} />
                      <div className="min-w-0">
                        <p className="text-sm font-serif font-bold text-stone-900 leading-relaxed">{claim.text}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-stone-500">
                          <span>{VERDICT_LABELS[claim.verdict]}</span>
                          <span>·</span>
                          <span>{claim.generatedBy === 'model' ? '模型生成，需复核' : '确定性摘要'}</span>
                          <span>·</span>
                          <span>{claim.evidenceIds.length} 条关联证据</span>
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="border-t border-stone-200 px-5 py-4">
            <h3 className="text-xs font-serif font-bold text-stone-900">来源时间线</h3>
            <div className="mt-2 space-y-2">
              {bundle.articles.length === 0 && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  当前客户端未加载该事件的来源文章。
                </p>
              )}
              {bundle.articles.map((article) => (
                <button
                  key={article.id}
                  type="button"
                  onClick={() => onOpenArticle(article)}
                  className="w-full text-left rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 px-3 py-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-serif font-bold text-stone-900 line-clamp-2">{article.title}</p>
                      <p className="mt-0.5 text-[10px] text-stone-500">
                        {article.sourceName || '未标注来源'} · {article.publishedAt || article.sourceDate || article.date || '时间未知'}
                      </p>
                    </div>
                    <ExternalLink className="w-3.5 h-3.5 text-stone-400 shrink-0 mt-0.5" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="border-2 border-stone-800 rounded-2xl bg-white overflow-hidden xl:sticky xl:top-20">
          <div className="px-5 py-3.5 border-b border-stone-200 bg-stone-50">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                <h2 className="font-serif font-black text-sm text-stone-950">证据画布</h2>
              </div>
              <span className="text-[10px] text-stone-500">{filteredClaimEvidence.length} 条</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: '全部' },
                { id: 'supports', label: '支持' },
                { id: 'contradicts', label: '相反' },
                { id: 'missing', label: '缺口' },
              ].map((filter) => (
                <button
                  key={filter.id}
                  type="button"
                  onClick={() => setEvidenceFilter(filter.id as EvidenceFilter)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-serif font-bold ${
                    evidenceFilter === filter.id
                      ? 'bg-stone-900 border-stone-900 text-white'
                      : 'bg-white border-stone-300 text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  {filter.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-stone-200 max-h-[42rem] overflow-y-auto">
            {filteredClaimEvidence.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-stone-400">当前筛选下没有证据。</div>
            ) : (
              filteredClaimEvidence.map((item) => {
                const check = sourceChecks[item.id];
                return (
                  <div key={item.id} className="px-5 py-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-mono font-bold ${
                            item.relation === 'contradicts'
                              ? 'bg-red-100 text-red-800'
                              : item.relation === 'missing'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-emerald-100 text-emerald-900'
                          }`}>
                            {item.relation === 'contradicts'
                              ? '相反'
                              : item.relation === 'missing'
                                ? '缺失'
                                : item.relation === 'context'
                                  ? '背景'
                                  : '支持'}
                          </span>
                          <span className="text-[10px] text-stone-500">{item.sourceType === 'primary_document' ? '一手文件' : '媒体报道'}</span>
                        </div>
                        <p className="mt-1 text-xs font-serif font-bold text-stone-900">{item.sourceName}</p>
                      </div>
                      {item.sourceUrl && (
                        <button
                          type="button"
                          onClick={() => void verifyEvidence(item)}
                          disabled={check?.loading}
                          className="shrink-0 px-2 py-1 rounded border border-stone-300 bg-white hover:bg-stone-50 text-[10px] font-serif font-bold text-stone-700 flex items-center gap-1"
                        >
                          {check?.loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Link2 className="w-3 h-3" />}
                          核验
                        </button>
                      )}
                    </div>
                    <blockquote className="border-l-2 border-stone-300 pl-2.5 text-xs text-stone-700 leading-relaxed">
                      {item.quote || item.note || '没有可展示的原文引句。'}
                    </blockquote>
                    {item.publishedAt && (
                      <p className="text-[10px] text-stone-400">
                        {formatDateTimeZh(item.publishedAt, '发布时间未知')}
                      </p>
                    )}
                    {check?.result && (
                      <div className={`rounded-lg px-2.5 py-2 text-[10px] ${
                        check.result.status === 'verified_quote'
                          ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                          : 'bg-amber-50 text-amber-900 border border-amber-200'
                      }`}>
                        <p className="font-bold flex items-center gap-1">
                          {check.result.status === 'verified_quote' ? <CheckCircle2 className="w-3 h-3" /> : <ShieldAlert className="w-3 h-3" />}
                          {check.result.status}
                        </p>
                        {check.result.matchedContext && <p className="mt-1 line-clamp-3">{check.result.matchedContext}</p>}
                      </div>
                    )}
                    {check?.error && <p className="text-[10px] text-red-700">{check.error}</p>}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      <section className="rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-[11px] text-stone-500 flex items-start gap-2">
        <GitCompare className="w-4 h-4 shrink-0 text-stone-400 mt-0.5" />
        这是证据画布的第一版：结论与证据按事件聚合，核验动作复用现有来源检查。聊天仍作为后续操作层，不会替代证据栏。
      </section>

      {forecastPickerOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-stone-950/75 p-3 backdrop-blur-sm sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="forecast-source-title"
            className="w-full max-w-xl overflow-hidden rounded-2xl border-2 border-stone-900 bg-[#FAF8F5] shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-5 py-4">
              <div>
                <h2 id="forecast-source-title" className="text-lg font-serif font-black text-stone-950">选择预测依据</h2>
                <p className="mt-0.5 text-xs text-stone-500">预测命题和验证标准将绑定所选原文，并关联当前事件。</p>
              </div>
              <button
                type="button"
                onClick={closeForecastPicker}
                className="p-2 rounded-lg text-stone-400 hover:text-stone-900 hover:bg-stone-200"
                aria-label="关闭预测依据选择"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[65vh] overflow-y-auto divide-y divide-stone-200">
              {forecastArticles.map((article) => (
                <button
                  key={article.id}
                  type="button"
                  onClick={() => openForecastForArticle(article)}
                  className="group flex w-full items-start justify-between gap-3 px-5 py-4 text-left hover:bg-white"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-serif font-bold text-stone-950 line-clamp-2 group-hover:text-[#E3120B]">
                      {article.title}
                    </p>
                    <p className="mt-1 text-[10px] text-stone-500">
                      {article.sourceName || '未标注来源'} · {formatDateTimeZh(article.publishedAt || article.sourceDate || article.date, '发布时间未知')}
                    </p>
                  </div>
                  <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-stone-400 group-hover:text-[#E3120B]" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {decisionOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-stone-950/75 p-3 backdrop-blur-sm sm:p-4">
          <form
            onSubmit={handleCreateDecision}
            role="dialog"
            aria-modal="true"
            aria-labelledby="event-decision-title"
            className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border-2 border-stone-900 bg-[#FAF8F5] shadow-2xl"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-stone-200 bg-[#FAF8F5] px-5 py-4">
              <div>
                <h2 id="event-decision-title" className="text-lg font-serif font-black text-stone-950">形成决策草稿</h2>
                <p className="mt-0.5 text-xs text-stone-500">先确认什么条件触发、届时做什么；关键假设等依据可按需补充。</p>
              </div>
              <button
                type="button"
                onClick={closeDecisionEditor}
                className="p-2 rounded-lg text-stone-400 hover:text-stone-900 hover:bg-stone-200"
                aria-label="关闭决策草稿"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className={`rounded-xl border p-3 text-xs leading-relaxed ${
                selectedWatchlistId
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                  : 'border-amber-300 bg-amber-50 text-amber-950'
              }`}>
                {selectedWatchlistId
                  ? '已确定这份决策要持续跟踪的对象。保存后将把当前事件、证据与行动规则一起记入该对象的判断档案。'
                  : '当前事件尚未匹配现有关注对象。请明确选择一个对象，或直接根据当前事件新建；系统不会自动把决策挂到无关对象上。'}
              </div>

              {availableWatchlists.length > 0 && (
                <label className="block space-y-1">
                  <span className="text-xs font-serif font-bold text-stone-800">关注对象</span>
                  <select
                    value={selectedWatchlistId}
                    onChange={(event) => {
                      setSelectedWatchlistId(event.target.value);
                      setShowQuickCreate(false);
                    }}
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">选择关注对象</option>
                    {availableWatchlists.map((item) => (
                      <option key={item.id} value={item.id}>{item.title}</option>
                    ))}
                  </select>
                </label>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-stone-500">
                  {availableWatchlists.length === 0
                    ? '还没有关注对象。可以先建一个最小对象，再继续保存决策。'
                    : '没有合适的对象时，可直接从当前事件新建。'}
                </p>
                <button
                  type="button"
                  onClick={() => setShowQuickCreate((value) => !value)}
                  className="text-xs font-serif font-bold text-[#E3120B] hover:text-red-800"
                >
                  {showQuickCreate ? '收起新建' : '用当前事件新建关注对象'}
                </button>
              </div>

              {showQuickCreate && (
                <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 space-y-2.5">
                  <label className="block space-y-1">
                    <span className="text-xs font-serif font-bold text-sky-950">新关注对象名称</span>
                    <input
                      value={newWatchlistTitle}
                      onChange={(event) => setNewWatchlistTitle(event.target.value)}
                      placeholder="默认使用当前事件标题，可改为更稳定的跟踪对象"
                      className="w-full rounded-lg border border-sky-300 bg-white px-3 py-2 text-sm"
                    />
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-[10px] leading-relaxed text-sky-800">
                      会自动关联当前事件的 {bundle.event.articleIds.length} 篇来源；后续可在「做判断 · 关注」补充别名和假设。
                    </p>
                    <button
                      type="button"
                      onClick={handleCreateWatchlist}
                      disabled={!newWatchlistTitle.trim()}
                      className="shrink-0 px-3 py-2 rounded-lg bg-stone-900 hover:bg-[#E3120B] disabled:opacity-40 text-white text-xs font-serif font-bold"
                    >
                      创建并继续
                    </button>
                  </div>
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-serif font-bold text-stone-800">当前判断</span>
                <textarea
                  value={thesis}
                  onChange={(event) => setThesis(event.target.value)}
                  rows={3}
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm resize-y"
                />
              </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block space-y-1">
                      <span className="text-xs font-serif font-bold text-stone-800">决策类型</span>
                      <select
                        value={decisionType}
                        onChange={(event) => setDecisionType(event.target.value as DecisionPacket['decisionType'])}
                        className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="observe">观察：等待明确信号</option>
                        <option value="act">行动：条件满足时推进</option>
                        <option value="avoid">回避：条件满足时收缩暴露</option>
                        <option value="forecast">预判：先记录情境判断</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-serif font-bold text-stone-800">触发条件</span>
                      <input
                        value={actionCondition}
                        onChange={(event) => setActionCondition(event.target.value)}
                        placeholder="若发生什么，就启动行动"
                        className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-xs font-serif font-bold text-stone-800">届时采取的行动</span>
                    <input
                      value={actionThen}
                      onChange={(event) => setActionThen(event.target.value)}
                      placeholder="例如：调整仓位、暂停采购、启动尽调或继续观察"
                      className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                    />
                  </label>

                  <details className="rounded-xl border border-stone-200 bg-white">
                    <summary className="cursor-pointer list-none px-3 py-2.5 text-xs font-serif font-bold text-stone-700 hover:text-stone-950">
                      补充判断依据、主观信心与复盘日期（可选）
                    </summary>
                    <div className="space-y-4 border-t border-stone-200 p-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block space-y-1">
                      <span className="text-xs font-serif font-bold text-stone-800">关键假设，每行一个</span>
                      <textarea
                        value={assumptions}
                        onChange={(event) => setAssumptions(event.target.value)}
                        rows={4}
                        placeholder="可留空，确认开始跟踪前再补充"
                        className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm resize-y"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-serif font-bold text-stone-800">替代解释，每行一个</span>
                      <textarea
                        value={alternatives}
                        onChange={(event) => setAlternatives(event.target.value)}
                        rows={4}
                        placeholder="最可能推翻当前判断的解释"
                        className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm resize-y"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-xs font-serif font-bold text-stone-800">失效条件，每行一个</span>
                    <textarea
                      value={invalidations}
                      onChange={(event) => setInvalidations(event.target.value)}
                      rows={3}
                      className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm resize-y"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block space-y-1">
                      <span className="text-xs font-serif font-bold text-stone-800">主观信心：{confidence}%</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={confidence}
                        onChange={(event) => setConfidence(Number(event.target.value))}
                        className="w-full"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-serif font-bold text-stone-800">复盘日期</span>
                      <input
                        type="date"
                        value={reviewAt}
                        onChange={(event) => setReviewAt(event.target.value)}
                        className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                  </div>
                    </div>
                  </details>

                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-950 leading-relaxed flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    保存后会冻结当前事件与证据；登录用户的个人账本会同步到服务端。不会触发真实提醒，也不构成投资建议。
                  </div>
            </div>

            <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-stone-200 bg-[#FAF8F5] px-5 py-3">
              <button
                type="button"
                onClick={closeDecisionEditor}
                className="px-4 py-2 rounded-lg text-xs font-serif font-bold text-stone-600 hover:bg-stone-200"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!selectedWatchlistId}
                className="px-4 py-2 rounded-lg bg-[#E3120B] hover:bg-red-700 disabled:opacity-40 text-white text-xs font-serif font-bold flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                保存决策草稿
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

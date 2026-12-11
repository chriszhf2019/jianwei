import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar,
  ChevronRight,
  ClipboardList,
  History,
  Pencil,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DecisionPacket,
  DecisionReviewOutcome,
  FollowedEvent,
  NewsArticle,
  WatchlistItem,
} from '../../types';
import { buildEventBundles } from '../../utils/decisionWorkflow';
import { apiFetch } from '../../utils/apiClient';
import {
  compareDecisionToEvent,
  eventBundleFromDecisionSnapshot,
  eventBundleFromVersion,
} from '../../utils/decisionReview';
import {
  buildDecisionReviewRecord,
  verifyDecisionReview,
} from '../../utils/decisionReviewRecord';
import {
  decisionDueInfo,
  decisionDueRank,
  type DecisionDueState,
} from '../../utils/decisionReviewSchedule';
import { formatDateZh, formatDateTimeZh } from '../../utils/dateUtils';
import { useEscapeClose } from '../../hooks/useEscapeClose';

interface DecisionPacketPanelProps {
  packets: DecisionPacket[];
  watchlists: WatchlistItem[];
  articles: NewsArticle[];
  followedEvents: FollowedEvent[];
  onRemove: (id: string) => void;
  onUpdate: (id: string, updates: Partial<DecisionPacket>) => void;
  onOpenPacket: (packetId: string) => void;
  onOpenEvent: (eventId: string) => void;
  onOpenChanges?: () => void;
  /** 从判断链路进入时，仅将当前案件的决策置顶高亮，不隐藏其他档案。 */
  focusPacketIds?: string[];
  initialAction?: { packetId: string; mode: 'edit' | 'review' } | null;
  onInitialActionHandled?: () => void;
}

const STATUS_LABELS: Record<DecisionPacket['status'], string> = {
  draft: '草稿',
  committed: '已确认',
  tracking: '跟踪中',
  due: '待复盘',
  reviewed: '已复盘',
  archived: '已归档',
};

const DECISION_TYPE_LABELS: Record<DecisionPacket['decisionType'], string> = {
  observe: '观察',
  act: '行动',
  avoid: '回避',
  forecast: '预判',
};

const REVIEW_OUTCOME_LABELS: Record<DecisionReviewOutcome, string> = {
  hold: '维持判断',
  adjust: '调整判断',
  close: '结束跟踪',
};

const DUE_STYLE: Record<DecisionDueState, string> = {
  draft: 'border-stone-300 bg-stone-100 text-stone-700',
  archived: 'border-stone-200 bg-stone-50 text-stone-400',
  overdue: 'border-red-200 bg-red-50 text-red-800',
  due_today: 'border-amber-300 bg-amber-50 text-amber-900',
  due_soon: 'border-sky-200 bg-sky-50 text-sky-800',
  upcoming: 'border-stone-200 bg-stone-50 text-stone-600',
  unscheduled: 'border-stone-200 bg-stone-50 text-stone-500',
  reviewed: 'border-emerald-200 bg-emerald-50 text-emerald-800',
};

export const DecisionPacketPanel: React.FC<DecisionPacketPanelProps> = ({
  packets,
  watchlists,
  articles,
  followedEvents,
  onRemove,
  onUpdate,
  onOpenPacket,
  onOpenEvent,
  onOpenChanges,
  focusPacketIds = [],
  initialAction = null,
  onInitialActionHandled,
}) => {
  const watchlistById = new Map(watchlists.map((item) => [item.id, item]));
  const followByEventId = useMemo(
    () => new Map(followedEvents.map((follow) => [follow.eventId, follow])),
    [followedEvents]
  );
  const eventBundlesById = useMemo(
    () => new Map(buildEventBundles(articles).map((bundle) => [bundle.event.id, bundle])),
    [articles]
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewVersionId, setReviewVersionId] = useState('');
  const [reviewOutcome, setReviewOutcome] = useState<DecisionReviewOutcome>('adjust');
  const [reviewSummary, setReviewSummary] = useState('');
  const [reviewThesis, setReviewThesis] = useState('');
  const [reviewConfidence, setReviewConfidence] = useState(50);
  const [reminderBusyId, setReminderBusyId] = useState<string | null>(null);
  const [reminderMessages, setReminderMessages] = useState<Record<string, string>>({});
  const closeEditor = useCallback(() => setEditingId(null), []);
  const closeReview = useCallback(() => setReviewingId(null), []);
  useEscapeClose(Boolean(editingId), closeEditor);
  useEscapeClose(Boolean(reviewingId), closeReview);
  const focusIds = useMemo(() => new Set(focusPacketIds), [focusPacketIds]);
  const packetsWithDue = useMemo(
    () => packets
      .map((packet) => ({ packet, due: decisionDueInfo(packet) }))
      .sort((left, right) => {
        const focusRank = Number(focusIds.has(right.packet.id)) - Number(focusIds.has(left.packet.id));
        if (focusRank !== 0) return focusRank;
        const rank = decisionDueRank(left.due.state) - decisionDueRank(right.due.state);
        if (rank !== 0) return rank;
        return Date.parse(left.packet.reviewAt) - Date.parse(right.packet.reviewAt);
      }),
    [packets, focusIds]
  );
  const dueCount = packetsWithDue.filter(({ due }) => due.urgent).length;
  const canUseWechatReminder = typeof window !== 'undefined'
    && Boolean((window as any).wx?.miniProgram?.navigateTo);
  const [draft, setDraft] = useState({
    decisionType: 'observe' as DecisionPacket['decisionType'],
    thesis: '',
    keyAssumptions: '',
    alternatives: '',
    invalidationSignals: '',
    actionCondition: '',
    actionThen: '',
    confidence: 50,
    reviewAt: '',
  });

  const startEditing = (packet: DecisionPacket) => {
    setEditingId(packet.id);
    setDraft({
      decisionType: packet.decisionType,
      thesis: packet.thesis,
      keyAssumptions: packet.keyAssumptions.join('\n'),
      alternatives: packet.alternatives.join('\n'),
      invalidationSignals: packet.invalidationSignals.join('\n'),
      actionCondition: packet.action?.ifCondition || '',
      actionThen: packet.action?.thenAction || '',
      confidence: packet.confidence,
      reviewAt: packet.reviewAt ? packet.reviewAt.slice(0, 10) : '',
    });
  };

  const saveEditing = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingId) return;
    onUpdate(editingId, {
      decisionType: draft.decisionType,
      thesis: draft.thesis.trim(),
      keyAssumptions: splitLines(draft.keyAssumptions),
      alternatives: splitLines(draft.alternatives),
      invalidationSignals: splitLines(draft.invalidationSignals),
      action: draft.actionThen.trim()
        ? {
            ifCondition: draft.actionCondition.trim(),
            thenAction: draft.actionThen.trim(),
          }
        : undefined,
      confidence: draft.confidence,
      reviewAt: draft.reviewAt
        ? new Date(`${draft.reviewAt}T09:00:00`).toISOString()
        : new Date().toISOString(),
    });
    setEditingId(null);
    setReminderMessages((current) => {
      const next = { ...current };
      delete next[editingId];
      return next;
    });
  };

  const startTracking = (packet: DecisionPacket) => {
    if (!packet.thesis.trim()) {
      setReminderMessages((current) => ({
        ...current,
        [packet.id]: '请先填写当前判断，再确认开始跟踪。',
      }));
      startEditing(packet);
      return;
    }
    if (!packet.action?.thenAction?.trim()) {
      setReminderMessages((current) => ({
        ...current,
        [packet.id]: '请先补充触发条件与届时行动，再确认开始跟踪。',
      }));
      startEditing(packet);
      return;
    }
    onUpdate(packet.id, {
      status: 'tracking',
      committedAt: new Date().toISOString(),
      reviewAt: packet.reviewAt || new Date().toISOString(),
    });
  };

  const confirmRemove = (packet: DecisionPacket) => {
    if (window.confirm(`删除决策档案“${packet.title}”？冻结的事件快照也会从个人账本中移除。`)) {
      onRemove(packet.id);
    }
  };

  const requestWechatReminder = async (packet: DecisionPacket) => {
    const wxApi = (window as any).wx;
    if (!wxApi?.miniProgram?.navigateTo) {
      setReminderMessages((current) => ({
        ...current,
        [packet.id]: '请在微信小程序内开启提醒。',
      }));
      return;
    }
    setReminderBusyId(packet.id);
    setReminderMessages((current) => ({ ...current, [packet.id]: '' }));
    try {
      const response = await apiFetch('/api/wechat/reminders/handoff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decisionId: packet.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.handoff || !data?.templateId) {
        const message = response.status === 401
          ? '请先登录见微，再开启微信提醒。'
          : data?.message || data?.error || '微信提醒暂不可用。';
        setReminderMessages((current) => ({
          ...current,
          [packet.id]: String(message),
        }));
        return;
      }
      const url = `/pages/subscribe/subscribe?handoff=${encodeURIComponent(data.handoff)}&templateId=${encodeURIComponent(data.templateId)}`;
      wxApi.miniProgram.navigateTo({
        url,
        fail: () => {
          setReminderMessages((current) => ({
            ...current,
            [packet.id]: '无法打开微信提醒设置页。',
          }));
        },
      });
    } catch {
      setReminderMessages((current) => ({
        ...current,
        [packet.id]: '微信提醒请求失败，请稍后重试。',
      }));
    } finally {
      setReminderBusyId(null);
    }
  };

  const startReview = (packet: DecisionPacket) => {
    const follow = followByEventId.get(packet.primaryEventId);
    const versions = [...(follow?.versions || [])].sort(
      (left, right) => Date.parse(right.capturedAt) - Date.parse(left.capturedAt)
    );
    setReviewingId(packet.id);
    setReviewVersionId(versions[0]?.id || '');
    setReviewOutcome('adjust');
    setReviewSummary('');
    setReviewThesis(packet.thesis);
    setReviewConfidence(packet.confidence);
  };

  useEffect(() => {
    if (!initialAction) return;
    const packet = packets.find((item) => item.id === initialAction.packetId);
    if (!packet) {
      onInitialActionHandled?.();
      return;
    }
    if (initialAction.mode === 'review' && packet.status !== 'draft') startReview(packet);
    else startEditing(packet);
    onInitialActionHandled?.();
    // The intent is consumed once; form state remains owned by this panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAction]);

  const reviewPacket = packets.find((packet) => packet.id === reviewingId);
  const reviewFollow = reviewPacket
    ? followByEventId.get(reviewPacket.primaryEventId)
    : undefined;
  const reviewVersions = [...(reviewFollow?.versions || [])].sort(
    (left, right) => Date.parse(right.capturedAt) - Date.parse(left.capturedAt)
  );
  const selectedReviewVersion = reviewVersions.find(
    (version) => version.id === reviewVersionId
  );
  const reviewCurrentEvent = reviewPacket
    ? eventBundlesById.get(reviewPacket.primaryEventId)
    : undefined;
  const reviewBundle = reviewPacket
    ? (selectedReviewVersion && reviewFollow
        ? eventBundleFromVersion(selectedReviewVersion, reviewFollow)
        : reviewCurrentEvent
          || (reviewPacket.eventSnapshot
            ? eventBundleFromDecisionSnapshot(
                reviewPacket.eventSnapshot,
                reviewPacket.primaryEventId
              )
            : undefined))
    : undefined;
  const reviewEvolution = reviewPacket && reviewBundle
    ? compareDecisionToEvent(reviewPacket, reviewBundle)
    : null;

  const saveReview = (event: React.FormEvent) => {
    event.preventDefault();
    if (!reviewPacket || !reviewEvolution || reviewSummary.trim().length < 8) return;
    const record = buildDecisionReviewRecord({
      packet: reviewPacket,
      version: selectedReviewVersion,
      evolution: reviewEvolution,
      updatedThesis: reviewThesis,
      updatedConfidence: reviewConfidence,
      outcome: reviewOutcome,
      summary: reviewSummary,
    });
    onUpdate(reviewPacket.id, {
      thesis: record.updatedThesis,
      confidence: record.updatedConfidence,
      status: reviewOutcome === 'close' ? 'reviewed' : 'tracking',
      reviewAt: record.nextReviewAt,
      reviews: [...(reviewPacket.reviews || []), record],
    });
    setReviewingId(null);
  };

  return (
    <section className="border-2 border-stone-800 rounded-xl bg-white p-5 sm:p-6 space-y-4 shadow-xs">
      <div className="flex items-start gap-2.5 border-b border-stone-200 pb-3">
        <ClipboardList className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
        <div>
          <h3 className="text-base font-serif font-bold text-stone-950">决策档案 ({packets.length})</h3>
          <p className="text-xs text-stone-500 mt-0.5">
            先确认“若发生什么、我要做什么”，再开始跟踪并到期复盘；二元命题请使用「推演与预测」。
          </p>
        </div>
      </div>

      {dueCount > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          有 {dueCount} 个决策包已到复盘窗口，已优先排列。
        </div>
      )}

      {focusIds.size > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          当前案件相关的决策已优先排列。
        </div>
      )}

      {packets.length === 0 ? (
        <div className="py-8 text-center text-xs text-stone-400">
          <p>暂无决策档案。从「看变化」或文章第四篇打开事件证据，确认关键假设与行动规则后即可生成决策草稿。</p>
          {onOpenChanges && (
            <button
              type="button"
              onClick={onOpenChanges}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-serif font-bold text-stone-800 hover:bg-stone-50"
            >
              去看变化
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-stone-200">
          {packetsWithDue.map(({ packet, due }) => {
            const watchlist = watchlistById.get(packet.watchlistId);
            const currentEvent = eventBundlesById.get(packet.primaryEventId);
            const evolution = currentEvent
              ? compareDecisionToEvent(packet, currentEvent)
              : null;
            const sourceVersionAt = packet.sourceEventVersionAt
              || packet.eventSnapshot?.frozenAt
              || packet.createdAt;
            return (
              <div
                key={packet.id}
                className={`py-4 space-y-3 ${focusIds.has(packet.id) ? 'my-2 rounded-xl border-2 border-red-300 bg-red-50/30 px-3' : ''}`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-mono text-emerald-900">
                        {STATUS_LABELS[packet.status]}
                      </span>
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-mono text-stone-700">
                        {DECISION_TYPE_LABELS[packet.decisionType]}
                      </span>
                      <span className="text-[11px] text-stone-500">{watchlist?.title || '关联关注已归档'}</span>
                      <span className="text-[10px] font-mono text-stone-400">
                        依据版本 {formatDateTimeZh(sourceVersionAt, '版本时间未知')}
                      </span>
                      {focusIds.has(packet.id) && (
                        <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-mono font-bold text-white">
                          当前案件
                        </span>
                      )}
                      <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${DUE_STYLE[due.state]}`}>
                        {due.label}
                      </span>
                    </div>
                    <h4 className="mt-1 text-sm font-serif font-bold text-stone-950 line-clamp-2">{packet.title}</h4>
                    <p className="mt-1 text-xs text-stone-600 line-clamp-2">{packet.thesis}</p>
                    {packet.action?.thenAction && (
                      <p className="mt-1 text-[11px] text-emerald-800">
                        行动规则：{packet.action.ifCondition ? `若「${packet.action.ifCondition}」` : '当条件触发时'}，则「{packet.action.thenAction}」
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {canUseWechatReminder
                      && ['committed', 'tracking', 'due'].includes(packet.status)
                      && Date.parse(packet.reviewAt) > Date.now() && (
                      <button
                        type="button"
                        onClick={() => void requestWechatReminder(packet)}
                        disabled={reminderBusyId === packet.id}
                        className="rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-[11px] font-serif font-bold text-sky-900 hover:bg-sky-100 disabled:opacity-50"
                      >
                        <Bell className="mr-1 inline h-3.5 w-3.5" />
                        {reminderBusyId === packet.id ? '准备中' : '微信提醒'}
                      </button>
                    )}
                    {packet.status === 'draft' ? (
                      <button
                        type="button"
                        onClick={() => startTracking(packet)}
                        className="rounded-lg bg-[#E3120B] px-3 py-1.5 text-[11px] font-serif font-bold text-white hover:bg-red-700"
                      >
                        {packet.action?.thenAction ? '确认并开始跟踪' : '补充行动后确认'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => startReview(packet)}
                        disabled={
                          !currentEvent
                          && !followByEventId.get(packet.primaryEventId)
                          && !packet.eventSnapshot
                        }
                        className={`rounded-lg px-2.5 py-1.5 text-[11px] font-serif font-bold text-white disabled:opacity-40 ${
                          due.urgent ? 'bg-[#E3120B] hover:bg-red-700' : 'bg-emerald-700 hover:bg-emerald-800'
                        }`}
                      >
                        {due.urgent ? '立即复盘' : '复盘'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenPacket(packet.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-[11px] font-serif font-bold text-stone-800 flex items-center gap-1"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                      打开快照
                    </button>
                    <button
                      type="button"
                      onClick={() => startEditing(packet)}
                      className="p-1.5 text-stone-400 hover:text-stone-900"
                      title="编辑决策包"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => confirmRemove(packet)}
                      className="p-1.5 text-stone-400 hover:text-rose-600"
                      title="删除决策档案"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                  <div className="rounded-lg bg-stone-50 px-3 py-2">
                    <span className="text-stone-400 block">主观信心</span>
                    <span className="font-mono font-bold text-stone-800">{packet.confidence}%</span>
                  </div>
                  <div className="rounded-lg bg-stone-50 px-3 py-2">
                    <span className="text-stone-400 block">冻结证据</span>
                    <span className="font-bold text-stone-800">
                      {packet.eventSnapshot?.evidence.length ?? packet.evidenceIds.length} 条
                    </span>
                  </div>
                  <div className="rounded-lg bg-stone-50 px-3 py-2">
                    <span className="text-stone-400 block">复盘日期</span>
                    <span className="font-mono font-bold text-stone-800 flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {formatDateZh(packet.reviewAt)}
                    </span>
                  </div>
                </div>
                {evolution?.hasChanges && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <p className="flex items-center gap-1.5 text-[11px] font-serif font-bold text-amber-950">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          决策后出现新进展
                          <span className="font-mono font-normal">
                            {evolution.newArticleCount} 篇新增来源
                          </span>
                        </p>
                        {evolution.newFacts.length > 0 && (
                          <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-amber-900">
                            新增事实：{evolution.newFacts.slice(0, 2).join('；')}
                          </p>
                        )}
                        {(evolution.strengthenedClaims.length > 0 || evolution.challengedClaims.length > 0) && (
                          <p className="mt-1 text-[11px] leading-relaxed text-amber-900">
                            {evolution.strengthenedClaims.length > 0 && `${evolution.strengthenedClaims.length} 条判断获得增强`}
                            {evolution.strengthenedClaims.length > 0 && evolution.challengedClaims.length > 0 && ' · '}
                            {evolution.challengedClaims.length > 0 && `${evolution.challengedClaims.length} 条判断受到挑战`}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenEvent(packet.primaryEventId)}
                        className="shrink-0 rounded-lg bg-amber-900 px-3 py-1.5 text-[11px] font-serif font-bold text-white hover:bg-[#E3120B]"
                      >
                        查看最新事件
                      </button>
                    </div>
                  </div>
                )}
                {(packet.reviews?.length || 0) > 0 && (
                  <details className="rounded-lg border border-emerald-200 bg-emerald-50/60">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-[11px] font-serif font-bold text-emerald-950">
                      <span className="flex items-center gap-1.5">
                        <History className="h-3.5 w-3.5" />
                        复盘记录 ({packet.reviews?.length})
                      </span>
                      <span className="font-sans text-[10px] font-normal text-emerald-700">
                        最近 {formatDateTimeZh(packet.reviews![packet.reviews!.length - 1].reviewedAt, '复盘时间未知')}
                      </span>
                    </summary>
                    <div className="space-y-2 border-t border-emerald-200 p-3">
                      {[...(packet.reviews || [])].reverse().map((review) => {
                        const valid = verifyDecisionReview(review);
                        return (
                          <div key={review.id} className="rounded-lg border border-emerald-200 bg-white p-3 text-[11px]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-serif font-bold text-stone-900">
                                {REVIEW_OUTCOME_LABELS[review.outcome]}
                              </span>
                              <span className="font-mono text-[10px] text-stone-500">
                                {formatDateTimeZh(review.reviewedAt, '复盘时间未知')}
                              </span>
                            </div>
                            <p className="mt-1 text-stone-700">{review.summary}</p>
                            <p className="mt-1 text-stone-500">
                              主观信心 {review.originalConfidence}% → {review.updatedConfidence}%
                            </p>
                            <p className="mt-1 text-stone-500">
                              {review.outcome === 'close'
                                ? '已结束后续提醒'
                                : review.nextReviewAt
                                  ? `下次复盘 ${formatDateZh(review.nextReviewAt)}`
                                  : '旧记录未保存下次复盘日期'}
                            </p>
                            <p className={`mt-1 flex items-center gap-1 text-[10px] ${valid ? 'text-emerald-700' : 'text-red-700'}`}>
                              <ShieldCheck className="h-3 w-3" />
                              {valid ? '完整性校验通过' : '完整性校验失败'} · {review.integrityHash.slice(0, 10)}…
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </details>
                )}
                {reminderMessages[packet.id] && (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                    {reminderMessages[packet.id]}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {editingId && (
        <div className="fixed inset-0 z-[90] bg-stone-950/70 backdrop-blur-sm p-4 flex items-center justify-center">
          <form
            onSubmit={saveEditing}
            role="dialog"
            aria-modal="true"
            aria-labelledby="decision-editor-title"
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border-2 border-stone-900 bg-[#FAF8F5] shadow-2xl"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-stone-200 bg-[#FAF8F5] px-5 py-4">
              <div>
                <h4 id="decision-editor-title" className="text-lg font-serif font-black text-stone-950">编辑决策包</h4>
                <p className="mt-0.5 text-xs text-stone-500">事件快照保持不变，只更新你的判断与复盘计划。</p>
              </div>
              <button
                type="button"
                onClick={closeEditor}
                className="rounded-lg p-2 text-stone-400 hover:bg-stone-200 hover:text-stone-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 p-5">
              <label className="block space-y-1">
                <span className="text-xs font-serif font-bold text-stone-800">当前判断</span>
                <textarea
                  value={draft.thesis}
                  onChange={(event) => setDraft((current) => ({ ...current, thesis: event.target.value }))}
                  rows={3}
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm resize-y"
                />
              </label>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-serif font-bold text-stone-800">决策类型</span>
                  <select
                    value={draft.decisionType}
                    onChange={(event) => setDraft((current) => ({
                      ...current,
                      decisionType: event.target.value as DecisionPacket['decisionType'],
                    }))}
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="observe">观察：先不行动，等待信号</option>
                    <option value="act">行动：条件满足时推进</option>
                    <option value="avoid">回避：条件满足时收缩暴露</option>
                    <option value="forecast">预判：先记录情境判断</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-serif font-bold text-stone-800">触发条件</span>
                  <input
                    value={draft.actionCondition}
                    onChange={(event) => setDraft((current) => ({ ...current, actionCondition: event.target.value }))}
                    placeholder="例如：官方确认扩产延期超过两个月"
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-serif font-bold text-stone-800">届时采取的行动</span>
                <input
                  value={draft.actionThen}
                  onChange={(event) => setDraft((current) => ({ ...current, actionThen: event.target.value }))}
                  placeholder="例如：下调仓位，并建立新的供应链核验清单"
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                />
              </label>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-serif font-bold text-stone-800">关键假设，每行一个</span>
                  <textarea
                    value={draft.keyAssumptions}
                    onChange={(event) => setDraft((current) => ({ ...current, keyAssumptions: event.target.value }))}
                    rows={4}
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm resize-y"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-serif font-bold text-stone-800">替代解释，每行一个</span>
                  <textarea
                    value={draft.alternatives}
                    onChange={(event) => setDraft((current) => ({ ...current, alternatives: event.target.value }))}
                    rows={4}
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm resize-y"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-serif font-bold text-stone-800">失效条件，每行一个</span>
                <textarea
                  value={draft.invalidationSignals}
                  onChange={(event) => setDraft((current) => ({ ...current, invalidationSignals: event.target.value }))}
                  rows={3}
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm resize-y"
                />
              </label>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-serif font-bold text-stone-800">主观信心：{draft.confidence}%</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={draft.confidence}
                    onChange={(event) => setDraft((current) => ({ ...current, confidence: Number(event.target.value) }))}
                    className="w-full"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-serif font-bold text-stone-800">复盘日期</span>
                  <input
                    type="date"
                    value={draft.reviewAt}
                    onChange={(event) => setDraft((current) => ({ ...current, reviewAt: event.target.value }))}
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                  />
                </label>
              </div>
            </div>
            <div className="sticky bottom-0 flex justify-end gap-2 border-t border-stone-200 bg-[#FAF8F5] px-5 py-3">
              <button
                type="button"
                onClick={closeEditor}
                className="rounded-lg px-4 py-2 text-xs font-serif font-bold text-stone-600 hover:bg-stone-200"
              >
                取消
              </button>
              <button
                type="submit"
                className="flex items-center gap-1.5 rounded-lg bg-stone-900 px-4 py-2 text-xs font-serif font-bold text-white hover:bg-[#E3120B]"
              >
                <Save className="h-3.5 w-3.5" />
                保存修改
              </button>
            </div>
          </form>
        </div>
      )}

      {reviewingId && reviewPacket && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-stone-950/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={saveReview}
            role="dialog"
            aria-modal="true"
            aria-labelledby="decision-review-title"
            className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl border-2 border-stone-900 bg-[#FAF8F5] shadow-2xl"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-stone-200 bg-[#FAF8F5] px-5 py-4">
              <div>
                <h4 id="decision-review-title" className="text-lg font-serif font-black text-stone-950">决策复盘</h4>
                <p className="mt-0.5 text-xs text-stone-500">对照事件版本，记录判断是否变化以及为什么变化。</p>
              </div>
              <button
                type="button"
                onClick={closeReview}
                className="rounded-lg p-2 text-stone-400 hover:bg-stone-200 hover:text-stone-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div className="rounded-xl border border-stone-200 bg-white p-4">
                <p className="text-[10px] font-serif font-bold text-stone-500">对照版本</p>
                {reviewVersions.length > 0 ? (
                  <select
                    value={reviewVersionId}
                    onChange={(event) => setReviewVersionId(event.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    {reviewVersions.map((version) => (
                      <option key={version.id} value={version.id}>
                        {formatDateTimeZh(version.capturedAt, '版本时间未知')} · {version.articleIds.length} 篇来源
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="mt-1.5 text-sm text-stone-700">当前事件版本</p>
                )}
                <p className="mt-2 text-[10px] text-stone-400">
                  原判断依据：{formatDateTimeZh(reviewPacket.sourceEventVersionAt || reviewPacket.createdAt, '依据时间未知')}
                </p>
              </div>

              {reviewEvolution ? (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                    <p className="text-[10px] font-serif font-bold text-emerald-900">新增事实</p>
                    <p className="mt-1 text-xs leading-relaxed text-stone-700">
                      {reviewEvolution.newFacts.length > 0
                        ? reviewEvolution.newFacts.slice(0, 3).join('；')
                        : '无新增事实'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-sky-200 bg-sky-50 p-3">
                    <p className="text-[10px] font-serif font-bold text-sky-900">判断变化</p>
                    <p className="mt-1 text-xs leading-relaxed text-stone-700">
                      {reviewEvolution.strengthenedClaims.length > 0 && `${reviewEvolution.strengthenedClaims.length} 条增强`}
                      {reviewEvolution.strengthenedClaims.length > 0 && reviewEvolution.challengedClaims.length > 0 && ' · '}
                      {reviewEvolution.challengedClaims.length > 0 && `${reviewEvolution.challengedClaims.length} 条受挑战`}
                      {reviewEvolution.strengthenedClaims.length === 0 && reviewEvolution.challengedClaims.length === 0 && '暂无可比较变化'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                    <p className="text-[10px] font-serif font-bold text-amber-900">仍未解决</p>
                    <p className="mt-1 text-xs leading-relaxed text-stone-700">
                      {reviewEvolution.openQuestions.length > 0
                        ? `${reviewEvolution.openQuestions.length} 个问题`
                        : '暂无明确缺口'}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  当前无法取得可比较的事件版本，不能保存本次复盘。
                </p>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-serif font-bold text-stone-800">原判断</span>
                  <textarea
                    value={reviewPacket.thesis}
                    readOnly
                    rows={4}
                    className="w-full rounded-lg border border-stone-200 bg-stone-100 px-3 py-2 text-sm text-stone-600"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-serif font-bold text-stone-800">复盘后的判断</span>
                  <textarea
                    value={reviewThesis}
                    onChange={(event) => setReviewThesis(event.target.value)}
                    rows={4}
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm resize-y"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-serif font-bold text-stone-800">复盘结论</span>
                  <select
                    value={reviewOutcome}
                    onChange={(event) => setReviewOutcome(event.target.value as DecisionReviewOutcome)}
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="hold">维持判断</option>
                    <option value="adjust">调整判断</option>
                    <option value="close">结束跟踪</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-serif font-bold text-stone-800">复盘主观信心：{reviewConfidence}%</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={reviewConfidence}
                    onChange={(event) => setReviewConfidence(Number(event.target.value))}
                    className="w-full"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-serif font-bold text-stone-800">为什么改变或维持判断</span>
                <textarea
                  value={reviewSummary}
                  onChange={(event) => setReviewSummary(event.target.value)}
                  rows={3}
                  placeholder="至少填写 8 个字，记录本次判断变化的依据。"
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm resize-y"
                />
              </label>
            </div>

            <div className="sticky bottom-0 flex justify-end gap-2 border-t border-stone-200 bg-[#FAF8F5] px-5 py-3">
              <button
                type="button"
                onClick={closeReview}
                className="rounded-lg px-4 py-2 text-xs font-serif font-bold text-stone-600 hover:bg-stone-200"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!reviewEvolution || reviewSummary.trim().length < 8}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-serif font-bold text-white hover:bg-emerald-800 disabled:opacity-40"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                保存复盘记录
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};

function splitLines(value: string): string[] {
  return value
    .split(/[\n,，;；]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

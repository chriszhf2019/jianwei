import { useState, useEffect, useRef, useCallback } from 'react';
import {
  HomeReadingMode,
  UserPersona,
  UserPersonaId,
  RadarKeyword,
  PredictionContract,
  KnowledgeItem,
  ReadingDensity,
  DefaultReadingRhythm,
  WatchlistItem,
  DecisionPacket,
  FollowedEvent,
  EventOutcomeRecord,
  PersonalJudgment,
  ResearchLog,
} from '../types';
import {
  USER_PERSONAS,
  INITIAL_RADAR_KEYWORDS,
  INITIAL_PREDICTION_CONTRACTS,
  INITIAL_KNOWLEDGE_ITEMS,
} from '../data/intelligenceData';
import { useLocalState } from './useLocalState';
import { logUserActivity } from '../utils/activityTracker';
import { apiFetch } from '../utils/apiClient';
import { reconcileRadarWatchlists } from '../utils/radarWatchlist';
import { savePredictionContractToLedger } from '../utils/predictionContractClient';
import { mergePredictionLedger, type LedgerIssue } from '../shared/predictionLedger';
import { useAuth } from '../state/AuthContext';
import {
  loadResearchCases,
  mergeResearchCasesFromServer,
  RESEARCH_CASES_CHANGED_EVENT,
  RESEARCH_CASES_KEY,
  RESEARCH_CASE_TOMBSTONES_KEY,
  type ResearchCase,
} from '../utils/researchCase';

const LEGACY_DEMO_PREDICTION_IDS = new Set(['contract-agent-2026', 'contract-semi-historical']);
const INTEREST_AI_SPLIT_MIGRATION_KEY = 'jianwei:interest-ai-split-v1';

function localId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 用户偏好与个人态：身份/雷达/收藏/契约/知识库，以及服务端偏好同步。 */
export function useUserPrefsStore() {
  const { authUser, authLoading } = useAuth();
  const isGuest = Boolean(authUser?.isGuest);

  const [homeReadingMode, setHomeReadingMode] = useLocalState<HomeReadingMode>(
    'home-reading-mode',
    'standard',
    { version: 1 }
  );
  const [selectedPersonaId, setSelectedPersonaId] = useLocalState<UserPersonaId>(
    'user-persona',
    'investor',
    { version: 1 }
  );
  const selectedPersona: UserPersona =
    USER_PERSONAS.find((p) => p.id === selectedPersonaId) || USER_PERSONAS[0];

  const [radarKeywords, setRadarKeywords] = useLocalState<RadarKeyword[]>(
    'radar-keywords',
    INITIAL_RADAR_KEYWORDS,
    { version: 1 }
  );
  const [bookmarkedIds, setBookmarkedIds] = useLocalState<string[]>(
    'bookmarked-article-ids',
    [],
    { version: 1 }
  );
  const [followedTags, setFollowedTags] = useLocalState<string[]>(
    'followed-tags',
    [],
    { version: 1 }
  );
  const [interestGroups, setInterestGroups] = useLocalState<string[]>(
    'news-interest-groups',
    [],
    { version: 1 }
  );
  const [personalNotes, setPersonalNotes] = useLocalState<string>('action-memo', '', {
    version: 1,
    legacyKey: 'jianwei-action-memo',
  });
  const [predictionContracts, setPredictionContracts] = useLocalState<PredictionContract[]>(
    'prediction-contracts',
    INITIAL_PREDICTION_CONTRACTS,
    { version: 1 }
  );
  const [knowledgeItems, setKnowledgeItems] = useLocalState<KnowledgeItem[]>(
    'jianwei-knowledge-ledger',
    INITIAL_KNOWLEDGE_ITEMS,
    { version: 1 }
  );
  const [watchlistItems, setWatchlistItems] = useLocalState<WatchlistItem[]>(
    'watchlists',
    [],
    { version: 1 }
  );
  const [decisionPackets, setDecisionPackets] = useLocalState<DecisionPacket[]>(
    'decision-packets',
    [],
    { version: 1 }
  );
  const [followedEvents, setFollowedEvents] = useLocalState<FollowedEvent[]>(
    'followed-events',
    [],
    { version: 1 }
  );
  // 事件结局登记（H2 研究数据）：一旦登记不回改，只允许显式撤销。
  const [eventOutcomes, setEventOutcomes] = useLocalState<EventOutcomeRecord[]>(
    'event-outcomes',
    [],
    { version: 1 }
  );
  // 个人判断档案：判断与复评只追加，不覆盖（3.0 P6）。
  const [personalJudgments, setPersonalJudgments] = useLocalState<PersonalJudgment[]>(
    'personal-judgments',
    [],
    { version: 1 }
  );
  // 研究进展：围绕事件/文章的连续提问与答复只追加（3.0 增量 · 连续研究）。
  const [researchLogs, setResearchLogs] = useLocalState<ResearchLog[]>(
    'research-logs',
    [],
    { version: 1 }
  );
  // 研究案本体存在 localStorage（由 utils/researchCase 读写）；这里镜像一份，
  // 既用于 /api/preferences 同步，也让“新建/删除研究案”能触发保存。
  const [researchCases, setResearchCases] = useState<ResearchCase[]>(() => loadResearchCases());
  useEffect(() => {
    const read = () => setResearchCases(loadResearchCases());
    // 跨标签页同步只认研究案相关的键，避免其他偏好变化也触发一次保存
    const onStorage = (event: StorageEvent) => {
      if (event.key && event.key !== RESEARCH_CASES_KEY && event.key !== RESEARCH_CASE_TOMBSTONES_KEY) return;
      read();
    };
    window.addEventListener(RESEARCH_CASES_CHANGED_EVENT, read);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(RESEARCH_CASES_CHANGED_EVENT, read);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const handleAddResearchLog = useCallback(
    (entry: ResearchLog) => {
      setResearchLogs((prev) => [entry, ...prev].slice(0, 200));
    },
    [setResearchLogs]
  );
  const [nickname, setNickname] = useLocalState<string>('user-nickname', '');
  const [readingDensity, setReadingDensity] = useLocalState<ReadingDensity>(
    'reading-density',
    'comfortable',
    { version: 1 }
  );
  const [defaultRhythm, setDefaultRhythm] = useLocalState<DefaultReadingRhythm>(
    'default-rhythm',
    'classic',
    { version: 1 }
  );

  const handleAddKnowledge = useCallback(
    (item: KnowledgeItem) => {
      setKnowledgeItems((prev) => [item, ...prev.filter((i) => i.id !== item.id && i.articleId !== item.articleId)]);
      logUserActivity({
        action: 'knowledge.deposit',
        entityType: 'knowledge',
        entityId: item.id,
        metadata: { title: item.title, category: item.category },
      });
    },
    [setKnowledgeItems]
  );

  const handleUpdateKnowledge = useCallback(
    (id: string, updates: Partial<KnowledgeItem>) => {
      setKnowledgeItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...updates } : item)));
    },
    [setKnowledgeItems]
  );

  const handleRemoveKnowledge = useCallback(
    (id: string) => {
      setKnowledgeItems((prev) => prev.filter((item) => item.id !== id));
    },
    [setKnowledgeItems]
  );

  const handleAddWatchlist = useCallback(
    (draft: Omit<WatchlistItem, 'id' | 'ownerUserId' | 'createdAt' | 'updatedAt'>): WatchlistItem => {
      const now = new Date().toISOString();
      const item: WatchlistItem = {
        ...draft,
        id: localId('wl'),
        ownerUserId: 'local',
        createdAt: now,
        updatedAt: now,
      };
      setWatchlistItems((prev) => [item, ...prev]);
      logUserActivity({
        action: 'watchlist.add',
        entityType: 'watchlist',
        entityId: item.id,
        metadata: { title: item.title, kind: item.kind, alertLevel: item.alertLevel },
      });
      return item;
    },
    [setWatchlistItems]
  );

  const handleUpdateWatchlist = useCallback(
    (id: string, updates: Partial<WatchlistItem>) => {
      setWatchlistItems((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, ...updates, id: item.id, ownerUserId: item.ownerUserId, updatedAt: new Date().toISOString() }
            : item
        )
      );
      logUserActivity({
        action: 'watchlist.update',
        entityType: 'watchlist',
        entityId: id,
        metadata: { fields: Object.keys(updates) },
      });
    },
    [setWatchlistItems]
  );

  const handleArchiveWatchlist = useCallback(
    (id: string) => {
      setWatchlistItems((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, status: 'archived', updatedAt: new Date().toISOString() } : item
        )
      );
      logUserActivity({
        action: 'watchlist.archive',
        entityType: 'watchlist',
        entityId: id,
      });
    },
    [setWatchlistItems]
  );

  const handleSaveDecisionPacket = useCallback(
    (packet: DecisionPacket) => {
      setDecisionPackets((prev) => [packet, ...prev.filter((item) => item.id !== packet.id)]);
      logUserActivity({
        action: 'decision.save',
        entityType: 'decision',
        entityId: packet.id,
        metadata: {
          eventId: packet.primaryEventId,
          articleIds: packet.eventSnapshot?.articles.map((article) => article.id) || [],
          title: packet.title,
          status: packet.status,
          decisionType: packet.decisionType,
          reviewAt: packet.reviewAt,
          hasAction: Boolean(packet.action?.thenAction?.trim()),
          confidence: packet.confidence,
        },
      });
    },
    [setDecisionPackets]
  );

  const handleUpdateDecisionPacket = useCallback(
    (id: string, updates: Partial<DecisionPacket>) => {
      setDecisionPackets((prev) =>
        prev.map((packet) =>
          packet.id === id
            ? { ...packet, ...updates, id: packet.id, updatedAt: new Date().toISOString() }
            : packet
        )
      );
      const latestReview = Array.isArray(updates.reviews) && updates.reviews.length > 0
        ? updates.reviews[updates.reviews.length - 1]
        : null;
      if (latestReview) {
        logUserActivity({
          action: 'decision.review',
          entityType: 'review',
          entityId: latestReview.id,
          metadata: {
            decisionId: id,
            outcome: latestReview.outcome,
            reviewedAt: latestReview.reviewedAt,
            originalConfidence: latestReview.originalConfidence,
            updatedConfidence: latestReview.updatedConfidence,
            nextReviewAt: latestReview.nextReviewAt,
          },
        });
      } else if (updates.status === 'tracking' || updates.status === 'committed') {
        logUserActivity({
          action: 'decision.confirm',
          entityType: 'decision',
          entityId: id,
          metadata: { status: updates.status, hasAction: Boolean(updates.action?.thenAction?.trim()) },
        });
      } else {
        logUserActivity({
          action: 'decision.update',
          entityType: 'decision',
          entityId: id,
          metadata: { fields: Object.keys(updates) },
        });
      }
    },
    [setDecisionPackets]
  );

  const handleRemoveDecisionPacket = useCallback(
    (id: string) => {
      setDecisionPackets((prev) => prev.filter((packet) => packet.id !== id));
      logUserActivity({
        action: 'decision.remove',
        entityType: 'decision',
        entityId: id,
      });
    },
    [setDecisionPackets]
  );

  const handleToggleFollowEvent = useCallback(
    (follow: FollowedEvent) => {
      const isRemoving = followedEvents.some((item) => item.eventId === follow.eventId);
      setFollowedEvents((prev) => (
        isRemoving
          ? prev.filter((item) => item.eventId !== follow.eventId)
          : [follow, ...prev]
      ));
      logUserActivity({
        action: isRemoving ? 'event.unfollow' : 'event.follow',
        entityType: 'event',
        entityId: follow.eventId,
        metadata: { title: follow.title, category: follow.category },
      });
    },
    [followedEvents, setFollowedEvents]
  );

  const handleMarkFollowedEventSeen = useCallback(
    (follow: FollowedEvent) => {
      setFollowedEvents((prev) =>
        prev.map((item) => (item.eventId === follow.eventId ? follow : item))
      );
      logUserActivity({
        action: 'event.change_acknowledged',
        entityType: 'event',
        entityId: follow.eventId,
        metadata: {
          title: follow.title,
          knownArticleCount: follow.knownArticleIds.length,
          versions: follow.versions?.length || 0,
          lastChangedAt: follow.lastChangedAt,
        },
      });
    },
    [setFollowedEvents]
  );

  const handleRemoveFollowedEvent = useCallback(
    (eventId: string) => {
      setFollowedEvents((prev) => prev.filter((item) => item.eventId !== eventId));
    },
    [setFollowedEvents]
  );

  const handleToggleBookmark = useCallback(
    (artId: string) => {
      const isRemoving = bookmarkedIds.includes(artId);
      setBookmarkedIds((prev) => (
        isRemoving ? prev.filter((id) => id !== artId) : [...prev, artId]
      ));
      logUserActivity({
        action: isRemoving ? 'article.unbookmark' : 'article.bookmark',
        entityType: 'article',
        entityId: artId,
      });
    },
    [bookmarkedIds, setBookmarkedIds]
  );

  const handleToggleFollowTag = useCallback(
    (tag: string) => {
      setFollowedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
    },
    [setFollowedTags]
  );

  const handleAddRadar = useCallback(
    (newR: RadarKeyword) => {
      setRadarKeywords((prev) => [newR, ...prev]);
      setWatchlistItems((prev) =>
        reconcileRadarWatchlists(prev, [newR], () => localId('wl'))
      );
    },
    [setRadarKeywords, setWatchlistItems]
  );

  const handleRemoveRadar = useCallback(
    (id: string) => {
      setRadarKeywords((prev) => prev.filter((r) => r.id !== id));
      setWatchlistItems((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          if (item.sourceRadarId !== id || item.status === 'archived') return item;
          changed = true;
          return { ...item, status: 'archived' as const, updatedAt: new Date().toISOString() };
        });
        return changed ? next : prev;
      });
    },
    [setRadarKeywords, setWatchlistItems]
  );

  const handleSaveContract = useCallback(
    async (contract: PredictionContract): Promise<PredictionContract | null> => {
      const saved = await savePredictionContractToLedger(contract);
      if (!saved) return null;
      setPredictionContracts((prev) => [
        saved,
        ...prev.filter((c) => c.id !== contract.id && c.id !== saved.id),
      ]);
      logUserActivity({
        action: 'prediction.save',
        entityType: 'prediction',
        entityId: saved.id,
        metadata: {
          title: saved.question,
          confidence: saved.aiPred?.confidence,
          targetVerificationDate: saved.targetVerificationDate,
          articleId: saved.articleId,
          eventId: saved.eventId,
        },
      });
      return saved;
    },
    [setPredictionContracts]
  );

  const handleResolveContract = useCallback(
    async (
      contractId: string,
      actualOutcome: string,
      status: PredictionContract['status'],
      brierScore?: number,
      outcomeSourceUrl?: string,
      reviewer?: string
    ): Promise<boolean> => {
      try {
        const response = await apiFetch(`/api/predictions/${encodeURIComponent(contractId)}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status,
            actualOutcome,
            outcomeEvidence: actualOutcome,
            outcomeSourceUrl,
            brierScore,
            reviewer,
          }),
        });
        const data = await response.json();
        if (!response.ok || !data?.contract) return false;
        const ledgerResponse = await apiFetch('/api/predictions');
        const ledgerData = await ledgerResponse.json();
        if (ledgerResponse.ok && Array.isArray(ledgerData?.contracts)) {
          setPredictionContracts(ledgerData.contracts);
        } else {
          setPredictionContracts((prev) =>
            prev.map((c) => (c.id === contractId ? data.contract : c))
          );
        }
        logUserActivity({
          action: 'prediction.resolve',
          entityType: 'prediction',
          entityId: contractId,
          metadata: { status, brierScore, hasEvidenceUrl: Boolean(outcomeSourceUrl), reviewer },
        });
        return true;
      } catch {
        return false;
      }
    },
    [setPredictionContracts]
  );

  const handleRemoveContract = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const response = await apiFetch(`/api/predictions/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!response.ok) return false;
        setPredictionContracts((prev) => prev.filter((c) => c.id !== id));
        return true;
      } catch {
        return false;
      }
    },
    [setPredictionContracts]
  );

  const handleReviewContract = useCallback(
    async (
      contractId: string,
      reviewer: string,
      decision: 'confirm' | 'dispute',
      notes?: string
    ): Promise<boolean> => {
      try {
        const response = await apiFetch(`/api/predictions/${encodeURIComponent(contractId)}/reviews`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reviewer, decision, notes }),
        });
        if (!response.ok) return false;
        const contractsResponse = await apiFetch('/api/predictions');
        const data = await contractsResponse.json();
        if (!contractsResponse.ok || !Array.isArray(data?.contracts)) return false;
        setPredictionContracts(data.contracts);
        logUserActivity({
          action: 'prediction.review',
          entityType: 'review',
          entityId: contractId,
          metadata: { decision, reviewer, hasNotes: Boolean(notes?.trim()) },
        });
        return true;
      } catch {
        return false;
      }
    },
    [setPredictionContracts]
  );

  useEffect(() => {
    setRadarKeywords((prev) =>
      prev
        .filter((item) => !/^rk-[1-6]$/.test(item.id))
        .map((rk) => ({
          ...rk,
          count: 0,
          countChange: '',
          sentimentTrend: '',
          marketAttention: '',
          recentNewsTitle: '',
        }))
    );
    setPredictionContracts((prev) =>
      prev.filter((contract) => !LEGACY_DEMO_PREDICTION_IDS.has(contract.id))
    );
    setBookmarkedIds((prev) => prev.filter((id) => id !== 'news-ai-agent-breakthrough'));
    setFollowedTags((prev) => prev.filter((tag) => tag !== '先进封装' && tag !== 'AI Agent'));
    try {
      if (!localStorage.getItem(INTEREST_AI_SPLIT_MIGRATION_KEY)) {
        setInterestGroups((prev) =>
          prev.includes('it') && !prev.includes('ai') ? [...prev, 'ai'] : prev
        );
        localStorage.setItem(INTEREST_AI_SPLIT_MIGRATION_KEY, '1');
      }
    } catch {
      /* 存储不可用时保持当前兴趣组 */
    }
  }, []);

  useEffect(() => {
    if (radarKeywords.length === 0) return;
    setWatchlistItems((prev) => {
      const next = reconcileRadarWatchlists(prev, radarKeywords, () => localId('wl'));
      return next === prev ? prev : next;
    });
  }, [radarKeywords, watchlistItems, setWatchlistItems]);

  /**
   * 预测账本同步。
   *
   * 原实现只在挂载时跑一次，且闭包里抓的是当时的本地列表：断网启动、被限流、
   * 服务端 500 时，那些判断会永远停在 localStorage 里（ledger:'local'），
   * 界面不提示、也没有重试——而「到期由账本结算」这条承诺只对服务端契约成立。
   *
   * 现在：合并规则收敛到 src/shared/predictionLedger.ts（纯函数、可单测），
   * 并在联网、标签页回到前台、手动重试时重新同步，把没进账本的条目明确暴露出来。
   */
  const contractsRef = useRef(predictionContracts);
  useEffect(() => {
    contractsRef.current = predictionContracts;
  }, [predictionContracts]);

  const [ledgerIssues, setLedgerIssues] = useState<LedgerIssue[]>([]);
  const [ledgerSync, setLedgerSync] = useState<{
    at: string | null;
    ok: boolean;
    error?: string;
    pendingCount: number;
  }>({ at: null, ok: false, pendingCount: 0 });
  const ledgerSyncingRef = useRef(false);
  const ledgerLastSyncRef = useRef(0);
  // 供提前返回时读取，避免把 ledgerSync 放进 useCallback 依赖里造成回调反复重建。
  const ledgerStateRef = useRef(ledgerSync);
  useEffect(() => {
    ledgerStateRef.current = ledgerSync;
  }, [ledgerSync]);

  const fetchServerContracts = useCallback(async (): Promise<PredictionContract[] | null> => {
    try {
      const response = await apiFetch('/api/predictions');
      if (!response.ok) return null;
      const data = await response.json();
      return Array.isArray(data?.contracts) ? (data.contracts as PredictionContract[]) : [];
    } catch {
      return null;
    }
  }, []);

  const syncPredictionLedger = useCallback(
    async (options?: { force?: boolean }): Promise<{ ok: boolean; pending: number }> => {
      if (ledgerSyncingRef.current) return { ok: false, pending: 0 };
      // 自动触发（联网/回前台）之间留 10 秒间隔，手动重试不受限。
      if (!options?.force && Date.now() - ledgerLastSyncRef.current < 10_000) {
        return { ok: ledgerStateRef.current.ok, pending: ledgerStateRef.current.pendingCount };
      }
      ledgerSyncingRef.current = true;
      try {
        let serverContracts = await fetchServerContracts();
        if (serverContracts === null) {
          // 拿不到账本时不动本地数据，只记录失败，避免把网络故障显示成「判断丢失」。
          setLedgerSync((prev) => ({ ...prev, ok: false, error: 'ledger_unreachable' }));
          return { ok: false, pending: contractsRef.current.filter((c) => c.ledger === 'local').length };
        }
        let merged = mergePredictionLedger(contractsRef.current, serverContracts);

        // 把只在本地的 pending 契约补录进账本。
        const pushable = merged.contracts.filter((contract) =>
          merged.pendingSyncIds.includes(contract.id)
        );
        let pushed = 0;
        for (const contract of pushable.slice(0, 20)) {
          const saved = await savePredictionContractToLedger(contract);
          if (saved) pushed += 1;
        }
        if (pushed > 0) {
          const refreshed = await fetchServerContracts();
          if (refreshed) {
            serverContracts = refreshed;
            merged = mergePredictionLedger(contractsRef.current, serverContracts);
          }
        }

        setPredictionContracts(merged.contracts);
        setLedgerIssues(merged.issues);
        ledgerLastSyncRef.current = Date.now();
        setLedgerSync({
          at: new Date().toISOString(),
          ok: true,
          pendingCount: merged.pendingSyncIds.length + merged.driftedIds.length,
        });
        return { ok: true, pending: merged.pendingSyncIds.length };
      } finally {
        ledgerSyncingRef.current = false;
      }
    },
    [fetchServerContracts, setPredictionContracts]
  );

  useEffect(() => {
    void syncPredictionLedger({ force: true });
  }, [syncPredictionLedger]);

  useEffect(() => {
    const retry = () => void syncPredictionLedger();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') retry();
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [syncPredictionLedger]);

  const preferencesHydratedRef = useRef(false);
  const preferencesVersionRef = useRef(0);
  const [preferencesHydrated, setPreferencesHydrated] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    let alive = true;
    // Guests keep their preferences in local storage only; there is no user row to sync.
    if (isGuest) {
      preferencesHydratedRef.current = false;
      setPreferencesHydrated(true);
      return () => {
        alive = false;
      };
    }
    const applyServerPreferences = (payload: any) => {
      if (!payload || typeof payload !== 'object') return;
      if (['standard', 'tongsu', 'dehydrated'].includes(payload.homeReadingMode)) {
        setHomeReadingMode(payload.homeReadingMode);
      }
      if (USER_PERSONAS.some((persona) => persona.id === payload.selectedPersonaId)) {
        setSelectedPersonaId(payload.selectedPersonaId);
      }
      if (Array.isArray(payload.radarKeywords)) setRadarKeywords(payload.radarKeywords);
      if (Array.isArray(payload.bookmarkedIds)) setBookmarkedIds(payload.bookmarkedIds.map(String));
      if (Array.isArray(payload.followedTags)) setFollowedTags(payload.followedTags.map(String));
      if (Array.isArray(payload.interestGroups)) setInterestGroups(payload.interestGroups.map(String));
      if (typeof payload.nickname === 'string') setNickname(payload.nickname.slice(0, 80));
      if (typeof payload.personalNotes === 'string') setPersonalNotes(payload.personalNotes.slice(0, 20_000));
      if (Array.isArray(payload.watchlistItems)) setWatchlistItems(payload.watchlistItems);
      if (Array.isArray(payload.decisionPackets)) setDecisionPackets(payload.decisionPackets);
      if (Array.isArray(payload.followedEvents)) setFollowedEvents(payload.followedEvents);
      if (Array.isArray(payload.eventOutcomes)) setEventOutcomes(payload.eventOutcomes);
      if (Array.isArray(payload.personalJudgments)) setPersonalJudgments(payload.personalJudgments);
      if (Array.isArray(payload.researchLogs)) setResearchLogs(payload.researchLogs);
      if (Array.isArray(payload.knowledgeItems)) setKnowledgeItems(payload.knowledgeItems);
      if (Array.isArray(payload.researchCases)) {
        setResearchCases(mergeResearchCasesFromServer(payload.researchCases));
      }
      if (payload.readingDensity === 'comfortable' || payload.readingDensity === 'compact') {
        setReadingDensity(payload.readingDensity);
      }
      if (
        payload.defaultRhythm === 'classic' ||
        payload.defaultRhythm === 'fast_dialogue' ||
        payload.defaultRhythm === 'data_driven'
      ) {
        setDefaultRhythm(payload.defaultRhythm);
      }
    };

    apiFetch('/api/preferences')
      .then((response) => {
        // 登出竞态 / 未登录：401 静默跳过，不回写、不抛
        if (!response.ok) return null;
        return response.json();
      })
      .then((data) => {
        if (!alive || !data) return;
        applyServerPreferences(data.payload);
        preferencesVersionRef.current = Number(data.version || 0);
        preferencesHydratedRef.current = true;
        setPreferencesHydrated(true);
      })
      .catch(() => undefined);

    return () => {
      alive = false;
    };
  }, [authLoading, isGuest, authUser?.id]);

  useEffect(() => {
    if (authLoading || isGuest || !preferencesHydrated || !preferencesHydratedRef.current) return;
    const timer = window.setTimeout(async () => {
      const payload = {
        homeReadingMode,
        selectedPersonaId,
        radarKeywords,
        bookmarkedIds,
        followedTags,
        interestGroups,
        nickname,
        personalNotes,
        knowledgeItems,
        watchlistItems,
        decisionPackets,
        followedEvents,
        eventOutcomes,
        personalJudgments,
        researchLogs,
        researchCases,
        readingDensity,
        defaultRhythm,
      };
      try {
        const response = await apiFetch('/api/preferences', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            version: preferencesVersionRef.current,
            payload,
          }),
        });
        if (!response.ok) {
          // 登出后变游客 / 会话失效：停止继续回写，避免反复 401 噪音
          if (response.status === 401 || response.status === 403) {
            preferencesHydratedRef.current = false;
          }
          return;
        }
        const data = await response.json();
        if (typeof data?.version === 'number') {
          preferencesVersionRef.current = data.version;
        }
      } catch {
        /* offline */
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [
    authLoading,
    isGuest,
    preferencesHydrated,
    homeReadingMode,
    selectedPersonaId,
    radarKeywords,
    bookmarkedIds,
    followedTags,
    interestGroups,
    nickname,
    personalNotes,
    knowledgeItems,
    watchlistItems,
    decisionPackets,
    followedEvents,
    eventOutcomes,
    personalJudgments,
    researchLogs,
    researchCases,
    readingDensity,
    defaultRhythm,
  ]);

  return {
    homeReadingMode,
    setHomeReadingMode,
    selectedPersonaId,
    setSelectedPersonaId,
    selectedPersona,
    radarKeywords,
    setRadarKeywords,
    bookmarkedIds,
    setBookmarkedIds,
    followedTags,
    setFollowedTags,
    interestGroups,
    setInterestGroups,
    personalNotes,
    setPersonalNotes,
    predictionContracts,
    setPredictionContracts,
    ledgerIssues,
    ledgerSync,
    retryPredictionLedger: () => syncPredictionLedger({ force: true }),
    knowledgeItems,
    setKnowledgeItems,
    watchlistItems,
    setWatchlistItems,
    decisionPackets,
    setDecisionPackets,
    followedEvents,
    setFollowedEvents,
    eventOutcomes,
    setEventOutcomes,
    personalJudgments,
    setPersonalJudgments,
    researchLogs,
    setResearchLogs,
    handleAddResearchLog,
    nickname,
    setNickname,
    readingDensity,
    setReadingDensity,
    defaultRhythm,
    setDefaultRhythm,
    preferencesHydrated,
    handleAddKnowledge,
    handleUpdateKnowledge,
    handleRemoveKnowledge,
    handleAddWatchlist,
    handleUpdateWatchlist,
    handleArchiveWatchlist,
    handleSaveDecisionPacket,
    handleUpdateDecisionPacket,
    handleRemoveDecisionPacket,
    handleToggleFollowEvent,
    handleMarkFollowedEventSeen,
    handleRemoveFollowedEvent,
    handleToggleBookmark,
    handleToggleFollowTag,
    handleAddRadar,
    handleRemoveRadar,
    handleSaveContract,
    handleResolveContract,
    handleRemoveContract,
    handleReviewContract,
  };
}

export type UserPrefsStore = ReturnType<typeof useUserPrefsStore>;

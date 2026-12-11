import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../state/AuthContext';
import type {
  DecisionPacket,
  FollowedEvent,
  KnowledgeItem,
  NewsArticle,
  PredictionContract,
  WatchlistItem,
} from '../types';
import { apiFetch } from '../utils/apiClient';
import {
  buildDecisionCases,
  decisionCaseInputFingerprint,
  summarizeDecisionCases,
  type DecisionCase,
  type DecisionCaseSummary,
} from '../utils/decisionCase';
import type { DecisionCaseProjection } from '../utils/decisionCaseProjection';

interface DecisionCasesInput {
  articles: NewsArticle[];
  watchlists: WatchlistItem[];
  followedEvents: FollowedEvent[];
  predictionContracts: PredictionContract[];
  decisionPackets: DecisionPacket[];
  knowledgeItems: KnowledgeItem[];
}

export function useDecisionCases(input: DecisionCasesInput): {
  cases: DecisionCase[];
  summary: DecisionCaseSummary;
  source: 'local' | 'server';
  syncedAt: string | null;
} {
  const { authUser } = useAuth();
  const ownerUserId = String(authUser?.id || '');
  const localCases = useMemo(
    () => buildDecisionCases(input),
    [
      input.articles,
      input.watchlists,
      input.followedEvents,
      input.predictionContracts,
      input.decisionPackets,
      input.knowledgeItems,
    ]
  );
  const localSummary = useMemo(() => summarizeDecisionCases(localCases), [localCases]);
  const localFingerprint = useMemo(
    () => decisionCaseInputFingerprint({
      ownerUserId,
      articles: input.articles,
      watchlists: input.watchlists,
      followedEvents: input.followedEvents,
      predictionContracts: input.predictionContracts,
      decisionPackets: input.decisionPackets,
      knowledgeItems: input.knowledgeItems,
    }),
    [
      ownerUserId,
      input.articles,
      input.watchlists,
      input.followedEvents,
      input.predictionContracts,
      input.decisionPackets,
      input.knowledgeItems,
    ]
  );
  const [projection, setProjection] = useState<DecisionCaseProjection | null>(null);

  useEffect(() => {
    let alive = true;
    let retryTimer: number | undefined;
    const loadProjection = async (allowRetry: boolean) => {
      try {
        const response = await apiFetch('/api/decision-cases');
        if (!response.ok) return;
        const data = await response.json() as DecisionCaseProjection;
        if (!alive || !Array.isArray(data?.cases) || !data?.summary) return;
        setProjection(data);
        if (allowRetry && data.sourceFingerprint !== localFingerprint) {
          retryTimer = window.setTimeout(() => void loadProjection(false), 1500);
        }
      } catch {
        /* 本地投影继续作为离线兜底。 */
      }
    };
    const timer = window.setTimeout(() => void loadProjection(true), 900);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [localFingerprint]);

  if (
    ownerUserId
    && projection?.source?.ownerUserId === ownerUserId
    && projection.sourceFingerprint === localFingerprint
  ) {
    return {
      cases: projection.cases,
      summary: projection.summary,
      source: 'server',
      syncedAt: projection.generatedAt || null,
    };
  }
  return { cases: localCases, summary: localSummary, source: 'local', syncedAt: null };
}

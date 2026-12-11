import type {
  DecisionPacket,
  FollowedEvent,
  KnowledgeItem,
  NewsArticle,
  PredictionContract,
  WatchlistItem,
} from '../types';
import {
  buildDecisionCases,
  decisionCaseInputFingerprint,
  summarizeDecisionCases,
  type DecisionCase,
  type DecisionCaseSummary,
} from './decisionCase';

export interface DecisionCaseProjection {
  cases: DecisionCase[];
  summary: DecisionCaseSummary;
  sourceFingerprint: string;
  source: {
    ownerUserId: string;
    corpusArticleCount: number;
    predictionContractCount: number;
    preferencesVersion: number;
  };
  generatedAt: string;
}

function records<T extends Record<string, any>>(value: unknown): T[] {
  return Array.isArray(value)
    ? value.filter((item): item is T => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];
}

export function projectDecisionCases(input: {
  ownerUserId?: string;
  articles: NewsArticle[];
  preferencesPayload: Record<string, any> | null;
  predictionContracts: PredictionContract[];
  preferencesVersion?: number;
  generatedAt?: string;
}): DecisionCaseProjection {
  const payload = input.preferencesPayload || {};
  const watchlists = records<WatchlistItem>(payload.watchlistItems)
    .filter((item) => Boolean(item.id && item.title && item.status));
  const followedEvents = records<FollowedEvent>(payload.followedEvents)
    .filter((item) => Boolean(item.eventId && item.title));
  const decisionPackets = records<DecisionPacket>(payload.decisionPackets)
    .filter((item) => Boolean(item.id && item.primaryEventId && item.status));
  const knowledgeItems = records<KnowledgeItem>(payload.knowledgeItems)
    .filter((item) => Boolean(item.id && item.articleId));
  const sourceFingerprint = decisionCaseInputFingerprint({
    ownerUserId: input.ownerUserId,
    articles: input.articles,
    watchlists,
    followedEvents,
    predictionContracts: input.predictionContracts,
    decisionPackets,
    knowledgeItems,
  });
  const cases = buildDecisionCases({
    articles: input.articles,
    watchlists,
    followedEvents,
    predictionContracts: input.predictionContracts,
    decisionPackets,
    knowledgeItems,
  });
  return {
    cases,
    summary: summarizeDecisionCases(cases),
    sourceFingerprint,
    source: {
      ownerUserId: String(input.ownerUserId || ''),
      corpusArticleCount: input.articles.length,
      predictionContractCount: input.predictionContracts.length,
      preferencesVersion: Number(input.preferencesVersion || 0),
    },
    generatedAt: input.generatedAt || new Date().toISOString(),
  };
}

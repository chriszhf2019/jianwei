import type { EventBundle } from './decisionWorkflow';
import type {
  ClaimVerdict,
  EventVersionSnapshot,
  FollowedEvent,
  NewsArticle,
} from '../types';
import { articleSortTime } from './articleTime';
import { getArticleCanonicalCategory } from './categoryClassifier';
import { buildCaseEvidence } from './eventCase';

function uniqueStrings(values: Array<string | undefined | null>): string[] {
  return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
}

function eventFacts(bundle: EventBundle): string[] {
  return uniqueStrings([
    ...bundle.event.delta.newFacts,
    ...bundle.event.delta.changedFacts,
    ...bundle.articles
      .filter((article) => article.id !== bundle.event.articleIds[0])
      .slice(-3)
      .map((article) => article.title),
  ]);
}

function latestArticle(bundle: EventBundle): NewsArticle | undefined {
  return [...bundle.articles].sort(
    (left, right) => articleSortTime(right) - articleSortTime(left)
  )[0];
}

export function createFollowedEvent(
  bundle: EventBundle,
  ownerUserId = 'local'
): FollowedEvent {
  const now = new Date().toISOString();
  const article = latestArticle(bundle);
  const initialDiffBase = buildEventVersionDiffFromClaims(
    [],
    [],
    bundle.claims.map((claim) => ({ text: claim.text, verdict: claim.verdict })),
    bundle,
    0
  );
  const initialDiff = { ...initialDiffBase, newFacts: [] };
  const evidence = buildCaseEvidence(bundle);
  return {
    id: bundle.event.id,
    ownerUserId,
    eventId: bundle.event.id,
    title: bundle.event.canonicalTitle,
    evidenceSnapshot: {
      tier: evidence.tier,
      grade: evidence.grade,
      independentSources: evidence.independentSources,
      contradictionCount: evidence.inventory.contradictionCount,
      capturedAt: now,
    },
    category: getArticleCanonicalCategory(article || {}),
    articleIds: [...bundle.event.articleIds],
    knownArticleIds: [...bundle.event.articleIds],
    knownFacts: eventFacts(bundle),
    knownClaims: bundle.claims.map((claim) => ({
      text: claim.text,
      verdict: claim.verdict,
    })),
    versions: [createVersionSnapshot(bundle, initialDiff, now)],
    lastChangedAt: bundle.event.lastChangedAt,
    lastSeenAt: now,
    followedAt: now,
    updatedAt: now,
  };
}

export function createHistoricalBundle(follow: FollowedEvent): EventBundle {
  const claims = (follow.knownClaims || []).map((claim, index) => ({
    id: `${follow.eventId}-history-${index}`,
    eventId: follow.eventId,
    text: claim.text,
    verdict: claim.verdict,
    generatedBy: 'deterministic' as const,
    evidenceIds: [],
    createdAt: follow.followedAt,
    updatedAt: follow.updatedAt,
  }));
  const facts = follow.knownFacts || [];
  return {
    event: {
      id: follow.eventId,
      canonicalTitle: follow.title,
      summary: facts[0] || follow.title,
      watchlistIds: [],
      articleIds: [...follow.knownArticleIds],
      claimIds: claims.map((claim) => claim.id),
      evidenceIds: [],
      state: 'stable',
      delta: {
        newFacts: [],
        changedFacts: [],
        contradictions: [],
        missingEvidence: ['当前客户端未加载该事件的完整语料，正在展示上次确认的历史基线。'],
      },
      firstSeenAt: follow.followedAt,
      lastChangedAt: follow.lastChangedAt,
      sourceCount: 0,
      independentSourceCount: 0,
    },
    claims,
    evidence: [],
    articles: [],
  };
}

export function followedEventNewArticleIds(
  follow: FollowedEvent,
  bundle: EventBundle
): string[] {
  const known = new Set(follow.knownArticleIds);
  return bundle.event.articleIds.filter((articleId) => !known.has(articleId));
}

export function followedEventNewFacts(
  follow: FollowedEvent,
  bundle: EventBundle
): string[] {
  const known = new Set(follow.knownFacts);
  return eventFacts(bundle).filter((fact) => !known.has(fact));
}

export function followedEventHasUpdate(
  follow: FollowedEvent,
  bundle: EventBundle
): boolean {
  if (followedEventNewArticleIds(follow, bundle).length > 0) return true;
  if (followedEventNewFacts(follow, bundle).length > 0) return true;
  return Date.parse(bundle.event.lastChangedAt) > Date.parse(follow.lastSeenAt);
}

export function markFollowedEventSeen(
  follow: FollowedEvent,
  bundle: EventBundle
): FollowedEvent {
  const now = new Date().toISOString();
  const diff = buildEventVersionDiff(follow, bundle);
  const previousVersions = Array.isArray(follow.versions) ? follow.versions : [];
  const versions = previousVersions.length > 0
    ? previousVersions
    : [createVersionSnapshot(
        {
          ...bundle,
          event: {
            ...bundle.event,
            articleIds: follow.knownArticleIds,
          },
          claims: (follow.knownClaims || []).map((claim, index) => ({
            id: `${follow.eventId}-legacy-${index}`,
            eventId: follow.eventId,
            text: claim.text,
            verdict: claim.verdict,
            generatedBy: 'deterministic',
            evidenceIds: [],
            createdAt: follow.followedAt,
            updatedAt: follow.followedAt,
          })),
        },
        {
          newArticleCount: 0,
          newFacts: [],
          strengthenedClaims: [],
          challengedClaims: [],
          resolvedQuestions: [],
          openQuestions: [],
        },
        follow.followedAt
      )];
  return {
    ...follow,
    title: bundle.event.canonicalTitle,
    articleIds: [...bundle.event.articleIds],
    knownArticleIds: [...bundle.event.articleIds],
    knownFacts: eventFacts(bundle),
    knownClaims: bundle.claims.map((claim) => ({
      text: claim.text,
      verdict: claim.verdict,
    })),
    versions: [...versions, createVersionSnapshot(bundle, diff, now)].slice(-24),
    lastChangedAt: bundle.event.lastChangedAt,
    lastSeenAt: now,
    updatedAt: now,
  };
}

export interface EventVersionDiff {
  newArticleCount: number;
  newFacts: string[];
  strengthenedClaims: string[];
  challengedClaims: string[];
  resolvedQuestions: string[];
  openQuestions: string[];
}

function normalizedClaim(value: string): string {
  return value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '').slice(0, 120);
}

function claimWasStrengthened(
  previous: ClaimVerdict,
  current: ClaimVerdict
): boolean {
  return ['inference', 'unknown', 'unsupported'].includes(previous)
    && ['supported', 'contested'].includes(current);
}

function claimWasChallenged(
  previous: ClaimVerdict,
  current: ClaimVerdict
): boolean {
  return ['supported', 'inference'].includes(previous)
    && ['contested', 'unsupported'].includes(current);
}

export function buildEventVersionDiff(
  follow: FollowedEvent,
  bundle: EventBundle
): EventVersionDiff {
  const knownClaims = Array.isArray(follow.knownClaims) ? follow.knownClaims : [];
  return buildEventVersionDiffFromClaims(
    knownClaims,
    follow.knownFacts || [],
    bundle.claims.map((claim) => ({ text: claim.text, verdict: claim.verdict })),
    bundle,
    followedEventNewArticleIds(follow, bundle).length
  );
}

function buildEventVersionDiffFromClaims(
  previousClaims: Array<{ text: string; verdict: ClaimVerdict }>,
  previousFacts: string[],
  currentClaims: Array<{ text: string; verdict: ClaimVerdict }>,
  bundle: EventBundle,
  newArticleCount: number
): EventVersionDiff {
  const knownByText = new Map(
    previousClaims.map((claim) => [normalizedClaim(claim.text), claim])
  );
  const currentByText = new Map(
    currentClaims.map((claim) => [normalizedClaim(claim.text), claim])
  );
  const strengthenedClaims: string[] = [];
  const challengedClaims: string[] = [];
  const resolvedQuestions: string[] = [];

  for (const [key, previous] of knownByText) {
    const current = currentByText.get(key);
    if (!current) continue;
    if (
      ['inference', 'unknown', 'contested'].includes(previous.verdict)
      && current.verdict === 'supported'
    ) {
      resolvedQuestions.push(current.text);
    } else if (claimWasStrengthened(previous.verdict, current.verdict)) {
      strengthenedClaims.push(current.text);
    } else if (claimWasChallenged(previous.verdict, current.verdict)) {
      challengedClaims.push(current.text);
    }
  }

  const openQuestions = uniqueStrings([
    ...currentClaims
      .filter((claim) => ['inference', 'unknown', 'contested'].includes(claim.verdict))
      .map((claim) => claim.text),
    ...bundle.event.delta.missingEvidence,
  ]).slice(0, 6);

  return {
    newArticleCount,
    newFacts: eventFacts(bundle).filter((fact) => !new Set(previousFacts).has(fact)),
    strengthenedClaims: uniqueStrings(strengthenedClaims).slice(0, 5),
    challengedClaims: uniqueStrings(challengedClaims).slice(0, 5),
    resolvedQuestions: uniqueStrings(resolvedQuestions).slice(0, 5),
    openQuestions,
  };
}

function createVersionSnapshot(
  bundle: EventBundle,
  diff: EventVersionDiff,
  capturedAt: string
): EventVersionSnapshot {
  return {
    id: `${bundle.event.id}_${Date.parse(capturedAt).toString(36)}`,
    capturedAt,
    articleIds: [...bundle.event.articleIds],
    facts: eventFacts(bundle),
    claims: bundle.claims.map((claim) => ({
      text: claim.text,
      verdict: claim.verdict,
    })),
    diff: {
      newArticleCount: diff.newArticleCount,
      newFacts: [...diff.newFacts],
      strengthenedClaims: [...diff.strengthenedClaims],
      challengedClaims: [...diff.challengedClaims],
      resolvedQuestions: [...diff.resolvedQuestions],
      openQuestions: [...diff.openQuestions],
    },
  };
}

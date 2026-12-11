import type {
  ClaimRecord,
  ClaimVerdict,
  DecisionEventSnapshot,
  DecisionPacket,
  EventVersionSnapshot,
  FollowedEvent,
} from '../types';
import type { EventBundle } from './decisionWorkflow';

export interface DecisionEventEvolution {
  hasChanges: boolean;
  newArticleCount: number;
  newFacts: string[];
  strengthenedClaims: string[];
  challengedClaims: string[];
  openQuestions: string[];
}

export function eventBundleFromVersion(
  version: EventVersionSnapshot,
  follow: FollowedEvent
): EventBundle {
  const claims = version.claims.map((claim, index) => ({
    id: `${version.id}-claim-${index}`,
    eventId: follow.eventId,
    text: claim.text,
    verdict: claim.verdict,
    generatedBy: 'deterministic' as const,
    evidenceIds: [],
    createdAt: version.capturedAt,
    updatedAt: version.capturedAt,
  }));
  return {
    event: {
      id: follow.eventId,
      canonicalTitle: follow.title,
      summary: version.facts[0] || follow.title,
      watchlistIds: [],
      articleIds: [...version.articleIds],
      claimIds: claims.map((claim) => claim.id),
      evidenceIds: [],
      state: 'stable',
      delta: {
        newFacts: [...version.diff.newFacts],
        changedFacts: [],
        contradictions: [],
        missingEvidence: [...version.diff.openQuestions],
      },
      firstSeenAt: follow.followedAt,
      lastChangedAt: version.capturedAt,
      sourceCount: version.articleIds.length,
      independentSourceCount: version.articleIds.length,
    },
    claims,
    evidence: [],
    articles: [],
  };
}

export function eventBundleFromDecisionSnapshot(
  snapshot: DecisionEventSnapshot,
  eventId: string
): EventBundle {
  return {
    event: {
      ...snapshot.event,
      id: eventId,
      articleIds: [...snapshot.event.articleIds],
      claimIds: [...(snapshot.event.claimIds || [])],
      evidenceIds: [...(snapshot.event.evidenceIds || [])],
      delta: {
        newFacts: [...snapshot.event.delta.newFacts],
        changedFacts: [...snapshot.event.delta.changedFacts],
        contradictions: [...snapshot.event.delta.contradictions],
        missingEvidence: [...snapshot.event.delta.missingEvidence],
      },
    },
    claims: snapshot.claims.map((claim) => ({
      ...claim,
      evidenceIds: [...(claim.evidenceIds || [])],
    })),
    evidence: snapshot.evidence.map((item) => ({ ...item })),
    articles: [],
  };
}

function normalizeClaim(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '').slice(0, 120);
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function claimWasStrengthened(previous: ClaimVerdict, current: ClaimVerdict): boolean {
  return ['inference', 'unknown', 'unsupported'].includes(previous)
    && ['supported', 'contested'].includes(current);
}

function claimWasChallenged(previous: ClaimVerdict, current: ClaimVerdict): boolean {
  return ['supported', 'inference'].includes(previous)
    && ['contested', 'unsupported'].includes(current);
}

export function compareDecisionToEvent(
  packet: DecisionPacket,
  current: EventBundle
): DecisionEventEvolution {
  const frozenEvent = packet.eventSnapshot?.event;
  const frozenClaims: ClaimRecord[] = packet.eventSnapshot?.claims || [];
  const previousArticles = new Set(frozenEvent?.articleIds || []);
  const newArticleCount = current.event.articleIds.filter(
    (articleId) => !previousArticles.has(articleId)
  ).length;
  const knownFacts = new Set([
    ...(frozenEvent?.delta.newFacts || []),
    ...(frozenEvent?.delta.changedFacts || []),
  ]);
  const newFacts = uniqueStrings([
    ...current.event.delta.newFacts,
    ...current.event.delta.changedFacts,
  ]).filter((fact) => !knownFacts.has(fact));

  const frozenByText = new Map(
    frozenClaims.map((claim) => [normalizeClaim(claim.text), claim])
  );
  const currentByText = new Map(
    current.claims.map((claim) => [normalizeClaim(claim.text), claim])
  );
  const strengthenedClaims: string[] = [];
  const challengedClaims: string[] = [];
  for (const [key, previous] of frozenByText) {
    const next = currentByText.get(key);
    if (!next) continue;
    if (claimWasStrengthened(previous.verdict, next.verdict)) {
      strengthenedClaims.push(next.text);
    } else if (claimWasChallenged(previous.verdict, next.verdict)) {
      challengedClaims.push(next.text);
    }
  }

  const openQuestions = uniqueStrings([
    ...current.claims
      .filter((claim) => ['inference', 'unknown', 'contested'].includes(claim.verdict))
      .map((claim) => claim.text),
    ...current.event.delta.missingEvidence,
  ]).slice(0, 6);

  return {
    hasChanges:
      newArticleCount > 0
      || newFacts.length > 0
      || strengthenedClaims.length > 0
      || challengedClaims.length > 0,
    newArticleCount,
    newFacts,
    strengthenedClaims: uniqueStrings(strengthenedClaims).slice(0, 5),
    challengedClaims: uniqueStrings(challengedClaims).slice(0, 5),
    openQuestions,
  };
}

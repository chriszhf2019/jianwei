import type {
  DecisionPacket,
  DecisionReviewOutcome,
  DecisionReviewRecord,
  EventVersionSnapshot,
} from '../types';
import type { DecisionEventEvolution } from './decisionReview';

export function stableReviewHash(value: unknown): string {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function buildDecisionReviewRecord(input: {
  packet: DecisionPacket;
  version?: EventVersionSnapshot;
  evolution: DecisionEventEvolution;
  updatedThesis: string;
  updatedConfidence: number;
  outcome: DecisionReviewOutcome;
  summary: string;
  reviewedAt?: string;
}): DecisionReviewRecord {
  const reviewedAt = input.reviewedAt || new Date().toISOString();
  const reviewIntervalDays = input.outcome === 'adjust' ? 14 : input.outcome === 'hold' ? 30 : 0;
  const nextReviewAt = new Date(
    Date.parse(reviewedAt) + reviewIntervalDays * 24 * 60 * 60 * 1000
  ).toISOString();
  const payload = {
    reviewedAt,
    eventVersionId: input.version?.id,
    eventVersionAt: input.version?.capturedAt
      || input.packet.sourceEventVersionAt
      || input.packet.createdAt,
    originalThesis: input.packet.thesis,
    originalConfidence: input.packet.confidence,
    updatedThesis: input.updatedThesis.trim() || input.packet.thesis,
    updatedConfidence: input.updatedConfidence,
    outcome: input.outcome,
    nextReviewAt,
    summary: input.summary.trim(),
    keyFacts: input.evolution.newFacts.slice(0, 6),
    strengthenedClaims: input.evolution.strengthenedClaims.slice(0, 5),
    challengedClaims: input.evolution.challengedClaims.slice(0, 5),
  };
  return {
    id: `review_${stableReviewHash(payload)}`,
    ...payload,
    integrityHash: stableReviewHash(payload),
  };
}

export function verifyDecisionReview(record: DecisionReviewRecord): boolean {
  const { id: _id, integrityHash: _hash, ...payload } = record;
  return stableReviewHash(payload) === record.integrityHash;
}

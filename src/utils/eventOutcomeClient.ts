import { apiFetch } from './apiClient';
import type { EvidenceTier } from '../shared/judgmentVocabulary';

/** 事件结局双人盲评的服务端接口。盲态由服务端保证：满两条判定前不下发任何结论。 */

export type OutcomeVerdictValue = 'confirmed' | 'refuted' | 'undetermined';

export interface EventOutcomeReviewView {
  reviewer: string;
  createdAt: string;
  verdict?: OutcomeVerdictValue;
  basis?: string;
  sourceUrl?: string;
}

export interface EventOutcomeGroupView {
  eventId: string;
  title: string;
  count: number;
  sealed: boolean;
  status: 'pending' | 'agreed' | 'disputed';
  consensus?: OutcomeVerdictValue;
  grade?: EvidenceTier;
  snapshotTiming?: 'follow' | 'label';
  caliberVersion?: string;
  reviews: EventOutcomeReviewView[];
}

export interface EventOutcomeReviewDraft {
  eventId: string;
  reviewer: string;
  verdict: OutcomeVerdictValue;
  title?: string;
  basis?: string;
  sourceUrl?: string;
  grade?: EvidenceTier;
  snapshotTiming?: 'follow' | 'label';
  caliberVersion?: string;
}

export async function fetchEventOutcomeGroups(): Promise<EventOutcomeGroupView[] | null> {
  try {
    const response = await apiFetch('/api/event-outcomes');
    if (!response.ok) return null;
    const data = await response.json();
    return Array.isArray(data?.groups) ? (data.groups as EventOutcomeGroupView[]) : [];
  } catch {
    return null;
  }
}

export type EventOutcomeReviewResult =
  | { ok: true }
  | { ok: false; reason: 'reviewer_already_recorded' | 'offline' | 'other' };

export async function submitEventOutcomeReview(
  draft: EventOutcomeReviewDraft
): Promise<EventOutcomeReviewResult> {
  try {
    const response = await apiFetch(`/api/event-outcomes/${encodeURIComponent(draft.eventId)}/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reviewer: draft.reviewer,
        verdict: draft.verdict,
        title: draft.title,
        basis: draft.basis,
        sourceUrl: draft.sourceUrl,
        grade: draft.grade,
        snapshotTiming: draft.snapshotTiming,
        caliberVersion: draft.caliberVersion,
      }),
    });
    if (response.ok) return { ok: true };
    const payload = await response.json().catch(() => null);
    const error = String(payload?.error || '');
    if (error.includes('reviewer_already_recorded')) return { ok: false, reason: 'reviewer_already_recorded' };
    return { ok: false, reason: 'other' };
  } catch {
    return { ok: false, reason: 'offline' };
  }
}

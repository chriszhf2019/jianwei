import { apiFetch } from './apiClient';
import type { EvidenceTier } from '../shared/judgmentVocabulary';
import type { ShadowJudgmentView, ShadowKind } from './shadowPool';

/** 影子判断的服务端接口：只写一次、不可修改；结局复用事件双人盲评（未裁决不下发）。 */

export interface ShadowJudgmentDraft {
  eventId: string;
  kind: ShadowKind;
  probability?: number;
  rationale?: string;
  title?: string;
  grade?: EvidenceTier;
  deadlineAt?: string;
}

export async function fetchShadowJudgments(): Promise<ShadowJudgmentView[] | null> {
  try {
    const response = await apiFetch('/api/shadow-judgments');
    if (!response.ok) return null;
    const data = await response.json();
    return Array.isArray(data?.judgments) ? (data.judgments as ShadowJudgmentView[]) : [];
  } catch {
    return null;
  }
}

export type ShadowJudgmentResult =
  | { ok: true }
  | { ok: false; reason: 'already_recorded' | 'offline' | 'other' };

export async function submitShadowJudgment(
  draft: ShadowJudgmentDraft
): Promise<ShadowJudgmentResult> {
  try {
    const response = await apiFetch('/api/shadow-judgments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: draft.eventId,
        kind: draft.kind,
        probability: draft.probability,
        rationale: draft.rationale,
        title: draft.title,
        grade: draft.grade,
        deadlineAt: draft.deadlineAt,
      }),
    });
    if (response.ok) return { ok: true };
    const payload = await response.json().catch(() => null);
    const error = String(payload?.error || '');
    if (error.includes('already_recorded')) return { ok: false, reason: 'already_recorded' };
    return { ok: false, reason: 'other' };
  } catch {
    return { ok: false, reason: 'offline' };
  }
}

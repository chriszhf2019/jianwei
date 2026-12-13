import type { FollowedEvent, PredictionContract } from '../types';
import type { EvidenceTier } from '../shared/judgmentVocabulary';

/**
 * 影子组合：看过、想过但没立约的事件，也登记一笔判断并随事件结局结算。
 * 它估计的是"挑题造成的选择偏差"——主样本只统计签了约的题，天然乐观。
 *
 * 决断点：关注一个事件后 72 小时内必须做出决定——立约、登记影子判断、或明确放弃。
 * 超过决断点还悬着的事件单独计数，不悄悄溜走。
 */

export const DECISION_WINDOW_HOURS = 72;
export const SHADOW_MIN_SAMPLE = 20;

export type ShadowKind = 'shadow' | 'abandon';

export interface ShadowJudgmentView {
  eventId: string;
  kind: ShadowKind;
  probability?: number;
  rationale: string;
  title: string;
  grade?: EvidenceTier;
  deadlineAt?: string;
  createdAt: string;
  integrityValid: boolean;
  outcome: 'confirmed' | 'refuted' | 'undetermined' | null;
  outcomeStatus: 'unregistered' | 'pending' | 'disputed' | 'agreed';
}

export interface ShadowPoolStats {
  registered: number;
  shadow: number;
  abandon: number;
  /** 已裁决（含"未有定论"）的影子判断条数。 */
  adjudicated: number;
  /** 有确定结局（证实/推翻）的影子判断条数，Brier 的有效样本。 */
  determinate: number;
  confirmed: number;
  refuted: number;
  undetermined: number;
  meanProbability: number | null;
  confirmRate: number | null;
  brier: number | null;
}

export function buildShadowPoolStats(items: ShadowJudgmentView[]): ShadowPoolStats {
  const valid = items.filter((item) => item.integrityValid);
  const shadows = valid.filter((item) => item.kind === 'shadow');
  const scored = shadows.filter(
    (item) =>
      typeof item.probability === 'number' &&
      (item.outcome === 'confirmed' || item.outcome === 'refuted')
  );
  const confirmed = shadows.filter((item) => item.outcome === 'confirmed').length;
  const refuted = shadows.filter((item) => item.outcome === 'refuted').length;
  const undetermined = shadows.filter((item) => item.outcome === 'undetermined').length;
  const determinate = scored.length;
  const meanProbability =
    scored.length > 0
      ? Math.round((scored.reduce((sum, item) => sum + Number(item.probability), 0) / scored.length) * 10) / 10
      : null;
  const brier =
    scored.length > 0
      ? Math.round(
          (scored.reduce((sum, item) => {
            const p = Number(item.probability) / 100;
            const o = item.outcome === 'confirmed' ? 1 : 0;
            return sum + (p - o) ** 2;
          }, 0) /
            scored.length) *
            1000
        ) / 1000
      : null;
  return {
    registered: valid.length,
    shadow: shadows.length,
    abandon: valid.filter((item) => item.kind === 'abandon').length,
    adjudicated: shadows.filter((item) => item.outcome !== null).length,
    determinate,
    confirmed,
    refuted,
    undetermined,
    meanProbability,
    confirmRate: determinate > 0 ? Math.round((confirmed / determinate) * 1000) / 10 : null,
    brier,
  };
}

export interface DecisionPointStats {
  windowHours: number;
  /** 已过决断点的事件数。 */
  pastDeadline: number;
  /** 其中已做出决定（立约 / 影子 / 放弃）的事件数。 */
  closed: number;
  /** 过了决断点还没做决定的条数。 */
  open: number;
  /** 决断点遵守率（百分比，一位小数）。 */
  complianceRate: number | null;
}

export function buildDecisionStats(
  followedEvents: FollowedEvent[],
  contracts: PredictionContract[],
  shadowItems: ShadowJudgmentView[],
  now: number = Date.now()
): DecisionPointStats {
  const decidedEvents = new Set(
    shadowItems.filter((item) => item.integrityValid).map((item) => item.eventId)
  );
  contracts.forEach((contract) => {
    if (contract.eventId) decidedEvents.add(contract.eventId);
  });
  const windowMs = DECISION_WINDOW_HOURS * 60 * 60 * 1000;
  const pastDeadline = followedEvents.filter((follow) => {
    const followedAt = new Date(follow.followedAt).getTime();
    return Number.isFinite(followedAt) && now - followedAt > windowMs;
  });
  const closed = pastDeadline.filter((follow) => decidedEvents.has(follow.eventId)).length;
  return {
    windowHours: DECISION_WINDOW_HOURS,
    pastDeadline: pastDeadline.length,
    closed,
    open: pastDeadline.length - closed,
    complianceRate:
      pastDeadline.length > 0 ? Math.round((closed / pastDeadline.length) * 1000) / 10 : null,
  };
}

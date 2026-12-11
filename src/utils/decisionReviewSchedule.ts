import type { DecisionPacket } from '../types';

export type DecisionDueState =
  | 'draft'
  | 'archived'
  | 'reviewed'
  | 'overdue'
  | 'due_today'
  | 'due_soon'
  | 'upcoming'
  | 'unscheduled';

export interface DecisionDueInfo {
  state: DecisionDueState;
  daysUntil: number | null;
  label: string;
  urgent: boolean;
}

function localDayNumber(date: Date): number {
  return Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
  );
}

export function decisionDueInfo(
  packet: Pick<DecisionPacket, 'reviewAt' | 'status'>,
  now = new Date()
): DecisionDueInfo {
  if (packet.status === 'draft') {
    return { state: 'draft', daysUntil: null, label: '草稿未启动', urgent: false };
  }
  if (packet.status === 'archived') {
    return { state: 'archived', daysUntil: null, label: '已归档', urgent: false };
  }
  if (packet.status === 'reviewed') {
    return { state: 'reviewed', daysUntil: null, label: '已复盘', urgent: false };
  }
  const reviewDate = new Date(packet.reviewAt);
  if (!packet.reviewAt || Number.isNaN(reviewDate.getTime())) {
    return { state: 'unscheduled', daysUntil: null, label: '未设日期', urgent: false };
  }
  const daysUntil = localDayNumber(reviewDate) - localDayNumber(now);
  if (daysUntil < 0) {
    return {
      state: 'overdue',
      daysUntil,
      label: `逾期 ${Math.abs(daysUntil)} 天`,
      urgent: true,
    };
  }
  if (daysUntil === 0) {
    return { state: 'due_today', daysUntil, label: '今天复盘', urgent: true };
  }
  if (daysUntil <= 3) {
    return { state: 'due_soon', daysUntil, label: `${daysUntil} 天后复盘`, urgent: true };
  }
  return {
    state: 'upcoming',
    daysUntil,
    label: `${daysUntil} 天后复盘`,
    urgent: false,
  };
}

export function decisionDueRank(state: DecisionDueState): number {
  return {
    overdue: 0,
    due_today: 1,
    due_soon: 2,
    upcoming: 3,
    draft: 4,
    unscheduled: 5,
    reviewed: 6,
    archived: 7,
  }[state];
}

import { useEffect, useMemo, useState } from 'react';
import type { FollowedEvent, NewsArticle, PredictionContract } from '../types';
import { buildEventBundles } from '../utils/decisionWorkflow';
import { followedEventHasUpdate } from '../utils/eventFollow';
import { predictionDueInfo } from '../utils/predictionLedger';
import { LOCAL_STATE_CHANGED_EVENT } from './useLocalState';

const CHANGE_ACK_KEY = 'jianwei:change-brief-acknowledged-followed-events';
const CHANGE_IRRELEVANT_KEY = 'jianwei:change-brief-irrelevant-revisions';

function readStringArray(key: string): string[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export interface NavigationBadges {
  /** 关注事件里有新进展、且尚未核对或标记不相关的条数 */
  pendingChanges: number;
  /** 判断契约里已逾期、今日到期或 7 天内到期的条数 */
  dueJudgments: number;
}

/** 与「看变化」同一套：关注事件有新进展，且没被核对或标为不相关 */
export function countPendingChanges(
  articles: NewsArticle[],
  followedEvents: FollowedEvent[],
  acknowledged: Iterable<string> = [],
  irrelevant: Iterable<string> = []
): number {
  if (articles.length === 0 || followedEvents.length === 0) return 0;
  const bundlesById = new Map(buildEventBundles(articles).map((bundle) => [bundle.event.id, bundle]));
  const acknowledgedSet = new Set(acknowledged);
  const irrelevantSet = new Set(irrelevant);
  return followedEvents.filter((follow) => {
    const bundle = bundlesById.get(follow.eventId);
    if (!bundle || !followedEventHasUpdate(follow, bundle)) return false;
    const revisionKey = `${bundle.event.id}@${bundle.event.lastChangedAt}`;
    return !acknowledgedSet.has(revisionKey) && !irrelevantSet.has(revisionKey);
  }).length;
}

/** 与「做判断」同一套到期口径：逾期 / 今日到期 / 7 天内到期 */
export function countDueJudgments(
  predictionContracts: PredictionContract[],
  now = new Date()
): number {
  return predictionContracts.filter((contract) =>
    ['overdue', 'due_today', 'due_soon'].includes(
      predictionDueInfo(contract.targetVerificationDate, contract.status, now).state
    )
  ).length;
}

/**
 * 导航角标只统计点进去真能看到、能处理的项目：
 * - 变化：与「看变化」的关注事件更新区同一套 followedEventHasUpdate 与已核对记录；
 * - 判断：与「做判断」同一套 predictionDueInfo（逾期 / 今日 / 7 天内）。
 * 不把全库所有变化都算成待办，避免数字大而无意义。
 */
export function useNavigationBadges(
  articles: NewsArticle[],
  followedEvents: FollowedEvent[],
  predictionContracts: PredictionContract[]
): NavigationBadges {
  const [storageTick, setStorageTick] = useState(0);

  useEffect(() => {
    const bump = () => setStorageTick((value) => value + 1);
    const onLocalState = (event: Event) => {
      const key = (event as CustomEvent<{ key?: string }>).detail?.key;
      if (!key || key === CHANGE_ACK_KEY || key === CHANGE_IRRELEVANT_KEY) bump();
    };
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === CHANGE_ACK_KEY || event.key === CHANGE_IRRELEVANT_KEY) bump();
    };
    window.addEventListener(LOCAL_STATE_CHANGED_EVENT, onLocalState);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LOCAL_STATE_CHANGED_EVENT, onLocalState);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const pendingChanges = useMemo(
    () =>
      countPendingChanges(
        articles,
        followedEvents,
        readStringArray(CHANGE_ACK_KEY),
        readStringArray(CHANGE_IRRELEVANT_KEY)
      ),
    // storageTick 让同一页面内核对后角标立即减少
    [articles, followedEvents, storageTick]
  );

  const dueJudgments = useMemo(
    () => countDueJudgments(predictionContracts),
    [predictionContracts]
  );

  return { pendingChanges, dueJudgments };
}

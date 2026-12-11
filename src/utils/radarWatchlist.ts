import type { AlertLevel, RadarKeyword, WatchlistItem } from '../types';

function normalizeKeyword(value: string): string {
  return value.trim().toLowerCase();
}

function alertLevelForRadar(level: RadarKeyword['level']): AlertLevel {
  if (level === 'red') return 'instant';
  if (level === 'green') return 'in_app_only';
  return 'daily';
}

function matchesRadar(item: WatchlistItem, radar: RadarKeyword): boolean {
  const target = normalizeKeyword(radar.keyword);
  return [item.title, ...item.aliases].some((value) => normalizeKeyword(value) === target);
}

export function watchlistItemFromRadar(
  radar: RadarKeyword,
  id: string,
  now: string
): WatchlistItem {
  return {
    id,
    ownerUserId: 'local',
    kind: 'theme',
    title: radar.keyword.trim(),
    aliases: [radar.keyword.trim()],
    sourceRadarId: radar.id,
    thesis: '',
    keyAssumptions: [],
    invalidationSignals: [],
    alertLevel: alertLevelForRadar(radar.level),
    status: 'active',
    relatedEntityIds: [],
    relatedArticleIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * 将旧雷达词并入关注对象。已有同名对象优先复用，避免升级后出现重复项。
 * 没有变化时返回原数组，便于在 effect 中安全去重。
 */
export function reconcileRadarWatchlists(
  items: WatchlistItem[],
  radars: RadarKeyword[],
  createId: () => string,
  now = new Date().toISOString()
): WatchlistItem[] {
  let next = items;

  for (const radar of radars) {
    if (next.some((item) => item.sourceRadarId === radar.id)) continue;

    const reusableIndex = next.findIndex(
      (item) => !item.sourceRadarId && item.status !== 'archived' && matchesRadar(item, radar)
    );
    if (reusableIndex >= 0) {
      if (next === items) next = [...items];
      next[reusableIndex] = {
        ...next[reusableIndex],
        sourceRadarId: radar.id,
        updatedAt: now,
      };
      continue;
    }

    next = [watchlistItemFromRadar(radar, createId(), now), ...next];
  }

  return next;
}

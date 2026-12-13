import type { NewsArticle } from "../types";
import { articleSortTime, parseArticleDate } from "./articleTime";
import { extractExplicitEventTime } from "./eventTime";

/**
 * 事件持久化的纯函数（3.0 P2-1）：不碰数据库，便于单测与复用。
 * 数据库写入在 server/database/events.ts。
 */

export const EVENT_PERSIST_WINDOW_DAYS = 14;
export const EVENT_PERSIST_MAX_ARTICLES = 3000;

/** 比较成员集合，得到新增与移除（排序稳定，便于比对历史）。 */
export function diffMembership(
  existing: Iterable<string>,
  next: string[],
): { added: string[]; removed: string[] } {
  const before = new Set(existing);
  const after = new Set(next);
  const added = [...after].filter((id) => !before.has(id)).sort();
  const removed = [...before].filter((id) => !after.has(id)).sort();
  return { added, removed };
}

/** 按时间窗与上限挑选参与聚类的文章（最新在前）。 */
export function selectRecentArticles(
  articles: NewsArticle[],
  withinDays: number,
  maxArticles: number,
  nowMs: number,
): NewsArticle[] {
  const cutoff = nowMs - withinDays * 24 * 60 * 60 * 1000;
  return articles
    .filter((article) => {
      const time = articleSortTime(article);
      return time > 0 && time >= cutoff;
    })
    .sort((left, right) => articleSortTime(right) - articleSortTime(left))
    .slice(0, Math.max(1, maxArticles));
}

/**
 * 窗口内到底有多少篇文章（不截断）。
 * 与 `selectRecentArticles` 配套用：两者之差就是本轮被上限截掉的数量，
 * 落库统计靠它把"没看到"和"没有新进展"分开说，不再让截断伪装成事件消失。
 */
export function countArticlesWithin(
  articles: NewsArticle[],
  withinDays: number,
  nowMs: number,
): number {
  const cutoff = nowMs - withinDays * 24 * 60 * 60 * 1000;
  let count = 0;
  for (const article of articles) {
    const time = articleSortTime(article);
    if (time > 0 && time >= cutoff) count += 1;
  }
  return count;
}

// —— 人工合并 / 拆分（3.0 P2-2）——

import type { EventRecord } from '../types';
import type { EventBundle } from './decisionWorkflow';
import { independentSourceKeys, sourceGroupKey } from './sourceGrouping';

export type EventOverrideRecord =
  | { id: number; kind: 'merge'; sourceIds: string[]; targetId: string }
  | {
      id: number;
      kind: 'split';
      parentId: string;
      articleIds: string[];
      newEventId: string;
      title: string;
    };

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const output: T[] = [];
  for (const item of items) {
    const value = key(item);
    if (seen.has(value)) continue;
    seen.add(value);
    output.push(item);
  }
  return output;
}

function recountEvent(event: EventRecord, articles: NewsArticle[]): EventRecord {
  return {
    ...event,
    articleIds: articles.map((article) => String(article.id)),
    sourceCount: new Set(articles.map((article) => article.sourceName).filter(Boolean)).size,
    independentSourceCount: independentSourceKeys(articles).size,
  };
}

/**
 * 把人工决定应用到派生结果上（纯函数，不改缓存对象）。
 *
 * 合并：source 事件的文章并入 target，source 从快照消失（落库时记为退役），
 * 决定本身已写入 event_overrides 与 event_edits，重建后可复现。
 * 拆分：从 parent 中取指定文章组成新事件；claim/evidence 不跟着拆（它们尚未落库），
 * 宁可留空也不编造归属。
 */
export function applyEventOverrides(
  bundles: EventBundle[],
  overrides: EventOverrideRecord[],
): { bundles: EventBundle[]; applied: number; skipped: number } {
  let applied = 0;
  let skipped = 0;
  const list: EventBundle[] = bundles.map((bundle) => ({
    event: { ...bundle.event, articleIds: [...bundle.event.articleIds] },
    claims: [...bundle.claims],
    evidence: [...bundle.evidence],
    articles: [...bundle.articles],
  }));
  const byId = new Map(list.map((bundle) => [bundle.event.id, bundle]));

  for (const override of overrides) {
    if (override.kind === 'merge') {
      const target = byId.get(override.targetId);
      if (!target) {
        skipped += 1;
        continue;
      }
      let changed = false;
      for (const sourceId of override.sourceIds) {
        const source = byId.get(sourceId);
        if (!source || source === target) continue;
        target.articles = uniqueBy([...target.articles, ...source.articles], (item) => String(item.id));
        target.claims = uniqueBy([...target.claims, ...source.claims], (item) => String(item.id));
        target.evidence = uniqueBy([...target.evidence, ...source.evidence], (item) => String(item.id));
        target.event = recountEvent(target.event, target.articles);
        byId.delete(sourceId);
        const index = list.indexOf(source);
        if (index >= 0) list.splice(index, 1);
        changed = true;
      }
      if (changed) applied += 1;
      else skipped += 1;
    } else if (override.kind === 'split') {
      const parent = byId.get(override.parentId);
      const moveIds = new Set(override.articleIds.map(String));
      const moved = parent ? parent.articles.filter((article) => moveIds.has(String(article.id))) : [];
      if (!parent || moved.length === 0 || moved.length === parent.articles.length) {
        skipped += 1;
        continue;
      }
      const remaining = parent.articles.filter((article) => !moveIds.has(String(article.id)));
      parent.articles = remaining;
      parent.event = recountEvent(parent.event, remaining);
      const times = moved
        .map((article) => articleSortTime(article))
        .filter((time) => time > 0);
      const newEvent: EventRecord = {
        id: override.newEventId,
        canonicalTitle: override.title || String(moved[0]?.title || '拆分事件'),
        summary: '',
        watchlistIds: [],
        articleIds: moved.map((article) => String(article.id)),
        claimIds: [],
        evidenceIds: [],
        state: 'new',
        delta: { newFacts: [], changedFacts: [], contradictions: [], missingEvidence: [] },
        firstSeenAt: times.length
          ? new Date(Math.min(...times)).toISOString()
          : parent.event.firstSeenAt,
        lastChangedAt: times.length
          ? new Date(Math.max(...times)).toISOString()
          : parent.event.lastChangedAt,
        sourceCount: new Set(moved.map((article) => article.sourceName).filter(Boolean)).size,
        independentSourceCount: independentSourceKeys(moved).size,
      };
      const bundle: EventBundle = { event: newEvent, claims: [], evidence: [], articles: moved };
      list.push(bundle);
      byId.set(newEvent.id, bundle);
      applied += 1;
    }
  }

  return { bundles: list, applied, skipped };
}

/**
 * 证据的独立性分组键（3.0 P3）：同一通讯社/同一来源地址归为一组。
 * 直接复用既有来源分组规则，不在落库时另造一套口径。
 */
export function evidenceIndependenceGroup(
  sourceName?: string | null,
  sourceUrl?: string | null,
): string {
  return sourceGroupKey(sourceName, sourceUrl);
}

// —— 双时间轴（3.0 P4）——

export type TimelineKind =
  | 'published_at'
  | 'first_public_at'
  | 'ingested_at'
  | 'event_first_seen'
  | 'snapshot_written'
  | 'event_time'
  | 'correction';

export interface TimelineEntry {
  id: string;
  kind: TimelineKind;
  at: string;
  label: string;
  sourceName?: string;
  articleId?: string;
  sourceUrl?: string;
}

function timelineHash(seed: string): string {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function timelineId(seed: string): string {
  return `tln_${timelineHash(seed)}`;
}

/**
 * 标题明确表示「澄清 / 更正 / 辟谣 / 撤回 / 致歉」的报道，才登记为修正类节点。
 * 这只说明**媒体公开报道了某方的澄清或更正**，不代表拿到了官方原文；
 * 因此节点保留来源名与链接，界面上也不写成「官方确认」。
 */
const CORRECTION_TITLE_RE = /澄清|更正|辟谣|撤回|致歉/;
/** 早报/晚报这类合集标题里常夹带「致歉」「澄清」，不能当成针对本事件的修正。 */
const ROUNDUP_TITLE_RE = /^(早报|晚报|午报|日报|周报|快讯|要闻|今日|一周)/;

export function isCorrectionHeadline(title: string | null | undefined): boolean {
  const text = String(title || '').trim();
  if (!text || ROUNDUP_TITLE_RE.test(text)) return false;
  const index = text.search(CORRECTION_TITLE_RE);
  return index >= 0 && index <= 24;
}

/**
 * 从真实时间字段生成时间线条目（纯函数）。
 *
 * 规则（3.0 P4）：每条只带一个明确的时间来源 kind——
 * published_at 只来自原文发布时间，ingested_at 只来自真实首次入库时间，
 * event_first_seen / snapshot_written 来自事件快照本身；
 * event_time 只接受标题里明示的日期（extractExplicitEventTime），发布日绝不代填；
 * first_public_at 是本事件最早一篇公开报道，用于区分「首次公开披露」与各篇报道时间。
 * 缺哪个就不生成哪条。
 */
export function buildTimelineEntries(
  bundle: EventBundle,
  opts: { ingestedAt?: (articleId: string) => string | undefined; nowIso: string },
): TimelineEntry[] {
  const event = bundle.event;
  const entries = new Map<string, TimelineEntry>();
  const add = (entry: TimelineEntry) => {
    if (!entries.has(entry.id)) entries.set(entry.id, entry);
  };
  for (const article of bundle.articles) {
    const articleId = String(article.id || '');
    if (!articleId) continue;
    const publishedTs = parseArticleDate(article.publishedAt);
    if (publishedTs !== null) {
      const at = new Date(publishedTs).toISOString();
      add({
        id: timelineId(`${event.id}|${articleId}|published_at|${at}`),
        kind: 'published_at',
        at,
        label: String(article.title || ''),
        sourceName: String(article.sourceName || ''),
        articleId,
        sourceUrl: article.sourceUrl ? String(article.sourceUrl) : undefined,
      });
      const explicit = extractExplicitEventTime(
        String(article.title || ''),
        article.publishedAt ? String(article.publishedAt) : null,
      );
      if (explicit) {
        add({
          id: timelineId(`${event.id}|${articleId}|event_time|${explicit.at}`),
          kind: 'event_time',
          at: explicit.at,
          label: `${article.title}（标题明示：${explicit.matched}）`,
          sourceName: String(article.sourceName || ''),
          articleId,
          sourceUrl: article.sourceUrl ? String(article.sourceUrl) : undefined,
        });
      }
    }
    if (publishedTs !== null && isCorrectionHeadline(article.title)) {
      const at = new Date(publishedTs).toISOString();
      add({
        id: timelineId(`${event.id}|${articleId}|correction|${at}`),
        kind: 'correction',
        at,
        label: `公开澄清/更正：${String(article.title || '')}`,
        sourceName: String(article.sourceName || ''),
        articleId,
        sourceUrl: article.sourceUrl ? String(article.sourceUrl) : undefined,
      });
    }
    const ingested = opts.ingestedAt?.(articleId);
    if (ingested) {
      const ingestedTs = parseArticleDate(ingested);
      if (ingestedTs !== null) {
        const at = new Date(ingestedTs).toISOString();
        add({
          id: timelineId(`${event.id}|${articleId}|ingested_at|${at}`),
          kind: 'ingested_at',
          at,
          label: String(article.title || ''),
          sourceName: String(article.sourceName || ''),
          articleId,
        });
      }
    }
  }
  const publishedEntries = [...entries.values()]
    .filter((entry) => entry.kind === 'published_at')
    .sort((left, right) => left.at.localeCompare(right.at));
  const earliest = publishedEntries[0];
  if (earliest) {
    add({
      id: timelineId(`${event.id}|first_public_at|${earliest.at}`),
      kind: 'first_public_at',
      at: earliest.at,
      label: `首次公开披露：${earliest.label}`,
      sourceName: earliest.sourceName,
      articleId: earliest.articleId,
      sourceUrl: earliest.sourceUrl,
    });
  }
  const firstSeenTs = parseArticleDate(event.firstSeenAt);
  if (firstSeenTs !== null) {
    const at = new Date(firstSeenTs).toISOString();
    add({
      id: timelineId(`${event.id}|event_first_seen|${at}`),
      kind: 'event_first_seen',
      at,
      label: event.canonicalTitle,
    });
  }
  const nowTs = parseArticleDate(opts.nowIso);
  if (nowTs !== null) {
    const at = new Date(nowTs).toISOString();
    add({
      id: timelineId(`${event.id}|snapshot_written|${at.slice(0, 10)}`),
      kind: 'snapshot_written',
      at,
      label: '事件快照写入',
    });
  }
  return [...entries.values()].sort(
    (left, right) => left.at.localeCompare(right.at) || left.id.localeCompare(right.id),
  );
}

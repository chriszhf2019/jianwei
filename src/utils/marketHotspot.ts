import type { NewsArticle } from '../types';
import { articleSortTime } from './articleTime';
import { headlineSimilarity } from './evidenceProfile';
import { sourceGroupKey } from './sourceGrouping';

/**
 * 市场热点：按用户选定的关键词，从站内真实语料里排出"最热 5 条"。
 * 热度是站内可复核计数（信源数 / 同题篇数 / 关键词命中 / 新鲜度），不是全网热度或市场真值。
 */

export interface HotspotPick {
  article: NewsArticle;
  score: number;
  /** 参与报道的独立信源数 */
  sourceCount: number;
  /** 同题（标题高度相似）的其它报道数 */
  relatedCount: number;
  /** 标题命中次数 */
  titleHits: number;
  /** 摘要命中次数 */
  summaryHits: number;
  /** 距现在的小时数；时间为空时为 null */
  hoursAgo: number | null;
  /** 展示给用户的热度依据 */
  reason: string;
}

const HOUR = 3600 * 1000;

function countHits(text: string, needle: string): number {
  if (!text || !needle) return 0;
  const hay = text.toLowerCase();
  const target = needle.toLowerCase();
  let count = 0;
  let idx = hay.indexOf(target);
  while (idx >= 0) {
    count += 1;
    idx = hay.indexOf(target, idx + target.length);
  }
  return count;
}

function freshnessWeight(hoursAgo: number | null): number {
  if (hoursAgo === null) return 0.3;
  if (hoursAgo <= 24) return 1;
  if (hoursAgo <= 48) return 0.7;
  if (hoursAgo <= 72) return 0.4;
  return 0.2;
}

/** 关键词命中文章（标题 / 副标题 / 摘要 / 标签 / 分类） */
export function matchHotspotArticles(articles: NewsArticle[], keyword: string): NewsArticle[] {
  const needle = keyword.trim().toLowerCase();
  if (!needle) return [];
  return articles.filter((article) => {
    const hay = [
      article.title,
      article.subtitle,
      article.summary,
      article.oneSentenceVerdict,
      article.category,
      ...(Array.isArray(article.tags) ? article.tags : []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(needle);
  });
}

function independentSourceCount(article: NewsArticle): number {
  return new Set(
    [
      article.sourceName ? sourceGroupKey(article.sourceName, article.sourceUrl) : '',
      ...((article.evidenceChain || []).map((item) =>
        item.sourceName ? sourceGroupKey(item.sourceName, item.sourceUrl) : ''
      )),
    ].filter(Boolean)
  ).size;
}

function formatReason(pick: Omit<HotspotPick, 'reason' | 'score'>): string {
  const parts = [
    pick.sourceCount > 1 ? `${pick.sourceCount} 家信源` : '1 家信源',
    pick.relatedCount > 0 ? `同题 ${pick.relatedCount} 篇` : '',
    pick.hoursAgo !== null ? (pick.hoursAgo <= 1 ? '最近 1 小时内' : `最近 ${Math.round(pick.hoursAgo)} 小时`) : '',
    pick.titleHits > 0 ? `标题命中 ${pick.titleHits} 次` : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

/**
 * 对关键词命中的文章排出热度 Top N（默认 5）。
 * 同题合并：标题相似度 ≥0.72 视为同一事件，只保留分数最高的一条，并把其余计为「同题」。
 */
export function rankHotspotArticles(
  articles: NewsArticle[],
  keyword: string,
  options: { limit?: number; now?: number } = {}
): HotspotPick[] {
  const limit = options.limit ?? 5;
  const now = options.now ?? Date.now();
  const matched = matchHotspotArticles(articles, keyword);
  if (matched.length === 0) return [];

  const scored = matched.map((article) => {
    const time = articleSortTime(article);
    const hoursAgo = time > 0 ? Math.max(0, (now - time) / HOUR) : null;
    const titleHits = countHits(article.title || '', keyword);
    const summaryHits = countHits(
      `${article.subtitle || ''} ${article.summary || ''} ${article.oneSentenceVerdict || ''}`,
      keyword
    );
    const sourceCount = independentSourceCount(article);
    const relatedCount = matched.filter(
      (other) => other.id !== article.id && headlineSimilarity(article.title, other.title) >= 0.72
    ).length;
    const score =
      3 * sourceCount + 2 * relatedCount + 2 * titleHits + summaryHits + freshnessWeight(hoursAgo) * 5;
    return {
      article,
      score,
      sourceCount,
      relatedCount,
      titleHits,
      summaryHits,
      hoursAgo,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (articleSortTime(b.article) || 0) - (articleSortTime(a.article) || 0);
  });

  const picks: HotspotPick[] = [];
  for (const item of scored) {
    if (picks.length >= limit) break;
    const duplicated = picks.some(
      (kept) => headlineSimilarity(kept.article.title, item.article.title) >= 0.72
    );
    if (duplicated) continue;
    picks.push({ ...item, reason: formatReason(item) });
  }
  return picks;
}

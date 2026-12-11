import type { NewsArticle } from '../types';
import { articleSortTime } from './articleTime';

/** 首屏最多载入的语料条数与单批大小，避免一次性拉取数万篇全文。 */
export const INITIAL_CORPUS_LOAD_LIMIT = 1000;
export const INITIAL_CORPUS_PAGE_SIZE = 500;

export interface CorpusCacheMetadata {
  savedAt: string;
  serverGeneratedAt: string | null;
  articleCount: number;
  newestPublishedAt: string | null;
}

export interface CorpusRefreshOutcome {
  cacheApplied: boolean;
  refreshSucceeded: boolean;
  refreshError?: unknown;
}

export function buildCorpusCacheMetadata(
  articles: NewsArticle[],
  options: {
    savedAt?: Date;
    serverGeneratedAt?: string | null;
  } = {}
): CorpusCacheMetadata {
  const savedAt = options.savedAt ?? new Date();
  let newestArticle: NewsArticle | null = null;
  let newestTimestamp = 0;

  for (const article of articles) {
    const timestamp = articleSortTime(article);
    if (timestamp > newestTimestamp) {
      newestTimestamp = timestamp;
      newestArticle = article;
    }
  }

  return {
    savedAt: savedAt.toISOString(),
    serverGeneratedAt: options.serverGeneratedAt || null,
    articleCount: articles.length,
    newestPublishedAt: newestArticle?.publishedAt || newestArticle?.sourceDate || newestArticle?.date || null,
  };
}

export function isCorpusCacheFresh(
  metadata: CorpusCacheMetadata | null | undefined,
  maxAgeMs = 30 * 60 * 1000,
  now = Date.now()
): boolean {
  if (!metadata?.savedAt) return false;
  const savedAt = Date.parse(metadata.savedAt);
  if (!Number.isFinite(savedAt) || savedAt > now) return false;
  return now - savedAt <= maxAgeMs;
}

/**
 * Cache hydration must finish before the server refresh starts. This keeps an
 * older IndexedDB snapshot from applying after the freshest server page.
 */
export async function hydrateCacheBeforeRefresh(
  hydrate: () => Promise<boolean>,
  refresh: () => Promise<void>
): Promise<CorpusRefreshOutcome> {
  let cacheApplied = false;
  try {
    cacheApplied = await hydrate();
  } catch (error) {
    console.warn('Hydrate corpus cache error:', error);
  }

  try {
    await refresh();
    return { cacheApplied, refreshSucceeded: true };
  } catch (refreshError) {
    return { cacheApplied, refreshSucceeded: false, refreshError };
  }
}

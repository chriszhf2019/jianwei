import type { NewsArticle } from '../types';
import { articleSortTime } from './articleTime';
import { buildEventBundles } from './decisionWorkflow';
import { headlineSimilarity } from './evidenceProfile';
import { inferDefaultEntityMentions } from './regionSemantics';

export interface FactChange {
  id: string;
  title: string;
  fact: string;
  articleId: string;
  sources: number;
}

export interface ReportsOnlyThread {
  id: string;
  title: string;
  articleId: string;
}

export interface WorldContinuity {
  windowHours: number;
  todayCount: number;
  beforeCount: number;
  newFacts: FactChange[];
  contested: FactChange[];
  reportsOnly: ReportsOnlyThread[];
  reportsOnlyTotal: number;
  newEntities: string[];
}

const DEFAULT_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;
const MAX_FACTS = 3;
const MAX_CONTESTED = 2;
const MAX_REPORTS_ONLY = 3;

/**
 * 只认结构化事实：AI 的一句话结论或七要素里的「发生了什么」。
 * 标题不算事实 —— 否则换个说法就会被误判成新事实。
 */
function structuredClaim(article: NewsArticle): string {
  const verdict = typeof article.oneSentenceVerdict === 'string' ? article.oneSentenceVerdict : '';
  const what = typeof article.sevenElements?.what === 'string' ? article.sevenElements.what : '';
  const text = (verdict || what).trim();
  return text.length >= 6 ? text : '';
}

function hasContradiction(article: NewsArticle): boolean {
  return Boolean(article.evidenceChain?.some((item) => item.relation === 'contradicts'));
}

function entitiesOf(article: NewsArticle): string[] {
  if (article.entityMentions && article.entityMentions.length > 0) {
    return article.entityMentions.map((item) => item.name).filter(Boolean);
  }
  return inferDefaultEntityMentions(article).map((item) => item.name);
}

function clip(text: string, max = 160): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * 变化追踪：只有"事实层面"的增量才算变化。
 * - 新事实：同一事件里，今天出现了此前没有的结构化事实。
 * - 相反证据：此前没有矛盾证据，今天出现了。
 * - 只多了报道：同一事件今天有新文章，但没有新事实 —— 如实归到这一类，不充数。
 * - 新面孔：今天近窗语料里首次出现的核心主体。
 * 全部基于站内语料，不做概率推断。
 */
export function buildWorldContinuity(
  articles: NewsArticle[],
  options: { hours?: number; now?: number } = {}
): WorldContinuity | null {
  if (articles.length === 0) return null;
  const hours = options.hours ?? DEFAULT_HOURS;
  const now = options.now ?? Date.now();
  const cutoff = now - hours * HOUR_MS;

  const today: NewsArticle[] = [];
  const before: NewsArticle[] = [];
  articles.forEach((article) => {
    if (articleSortTime(article) >= cutoff) today.push(article);
    else before.push(article);
  });
  if (today.length === 0) return null;

  const newFacts: FactChange[] = [];
  const contested: FactChange[] = [];
  const reportsOnly: ReportsOnlyThread[] = [];

  buildEventBundles(articles).forEach((bundle) => {
    const fresh = bundle.articles.filter((article) => articleSortTime(article) >= cutoff);
    const older = bundle.articles.filter((article) => articleSortTime(article) < cutoff);
    // 只有跨两段仍成立的事件才谈"变化"；全新事件已经在上方卡片里。
    if (fresh.length === 0 || older.length === 0) return;

    const anchor = fresh[0] || older[0];
    const title = bundle.event.canonicalTitle || anchor.title;
    const sources = new Set(bundle.articles.map((article) => article.sourceName).filter(Boolean)).size;
    const olderClaims = older.map(structuredClaim).filter(Boolean);

    // 相反证据优先：之前没有矛盾，今天出现。
    const contestedNow = fresh.find(hasContradiction);
    const contestedBefore = older.some(hasContradiction);
    if (contestedNow && !contestedBefore) {
      contested.push({
        id: bundle.event.id,
        title,
        fact: clip(structuredClaim(contestedNow) || contestedNow.title),
        articleId: contestedNow.id,
        sources,
      });
      return;
    }

    // 新事实：今天有结构化事实，且与此前所有事实都不相似。
    const freshClaims: NewsArticle[] = [];
    const seen = new Set<string>();
    fresh.forEach((article) => {
      const claim = structuredClaim(article);
      if (!claim) return;
      const key = claim.slice(0, 60);
      if (seen.has(key)) return;
      seen.add(key);
      const isNew = olderClaims.every((olderClaim) => headlineSimilarity(claim, olderClaim) < 0.5);
      if (isNew) freshClaims.push(article);
    });

    if (freshClaims.length > 0) {
      const best = freshClaims[0];
      newFacts.push({
        id: bundle.event.id,
        title,
        fact: clip(structuredClaim(best)),
        articleId: best.id,
        sources,
      });
      return;
    }

    reportsOnly.push({ id: bundle.event.id, title, articleId: anchor.id });
  });

  newFacts.sort((left, right) => right.sources - left.sources);
  contested.sort((left, right) => right.sources - left.sources);

  // 新面孔：今天近窗语料里首次出现的主体。
  const beforeEntities = new Set<string>();
  before.forEach((article) => entitiesOf(article).forEach((name) => beforeEntities.add(name)));
  const todayEntityCounts = new Map<string, number>();
  today.forEach((article) => {
    entitiesOf(article).forEach((name) => {
      if (beforeEntities.has(name)) return;
      todayEntityCounts.set(name, (todayEntityCounts.get(name) || 0) + 1);
    });
  });
  const newEntities = [...todayEntityCounts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 3)
    .map(([name]) => name);

  return {
    windowHours: hours,
    todayCount: today.length,
    beforeCount: before.length,
    newFacts: newFacts.slice(0, MAX_FACTS),
    contested: contested.slice(0, MAX_CONTESTED),
    reportsOnly: reportsOnly.slice(0, MAX_REPORTS_ONLY),
    reportsOnlyTotal: reportsOnly.length,
    newEntities,
  };
}

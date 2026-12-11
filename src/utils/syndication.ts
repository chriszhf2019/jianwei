import type { NewsArticle } from '../types';
import { articleSortTime } from './articleTime';
import { normalizeHeadline } from './evidenceProfile';
import { sourceGroupInfo, sourceGroupKey } from './sourceGrouping';

export type SyndicationSignal =
  | 'duplicate_url'
  | 'known_same_group'
  | 'same_headline'
  | 'likely_text_reuse';

export type TextBasis = 'page_text' | 'excerpt';

export interface SyndicationCandidate {
  id: string;
  signal: SyndicationSignal;
  confirmed: boolean;
  articleA: { id: string; title: string; sourceName: string; sourceUrl?: string };
  articleB: { id: string; title: string; sourceName: string; sourceUrl?: string };
  titleSimilarity: number;
  textSimilarity: number;
  textBasis: TextBasis;
  timeDeltaHours: number | null;
  note: string;
}

/** 短于这段的抓取结果当导航残片，不参与正文比较。 */
export const MIN_PAGE_TEXT_CHARS = 200;
/** 只比较正文开头，避免整页导航和页脚把重合度抬高。 */
export const PAGE_TEXT_COMPARE_CHARS = 4000;

function canonicalUrl(raw?: string | null): string {
  if (!raw) return '';
  try {
    const url = new URL(raw);
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|spm|from|source|ref|fbclid|gclid)/i.test(key)) url.searchParams.delete(key);
    }
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.toString().toLowerCase();
  } catch {
    return '';
  }
}

function normalizedText(article: NewsArticle): string {
  return normalizeHeadline(`${article.title || ''}${article.subtitle || ''}${article.summary || ''}`);
}

function bigrams(text: string): Map<string, number> {
  const map = new Map<string, number>();
  if (text.length < 2) return map;
  for (let i = 0; i < text.length - 1; i += 1) {
    const gram = text.slice(i, i + 2);
    map.set(gram, (map.get(gram) || 0) + 1);
  }
  return map;
}

export function textOverlap(a: string, b: string): number {
  const left = normalizedText({ title: a, summary: '' } as NewsArticle);
  const right = normalizedText({ title: b, summary: '' } as NewsArticle);
  if (!left || !right) return 0;
  const am = bigrams(left);
  const bm = bigrams(right);
  let intersection = 0;
  let union = 0;
  for (const [gram, count] of am) {
    const other = bm.get(gram) || 0;
    intersection += Math.min(count, other);
    union += Math.max(count, other);
  }
  for (const [gram, count] of bm) {
    if (!am.has(gram)) union += count;
  }
  return union ? intersection / union : 0;
}

function signalPriority(signal: SyndicationSignal): number {
  if (signal === 'duplicate_url') return 4;
  if (signal === 'known_same_group') return 3;
  if (signal === 'same_headline') return 2;
  return 1;
}

export function hoursBetween(earlierMs: number, laterMs: number): number {
  return Math.round((Math.abs(laterMs - earlierMs) / 3_600_000) * 10) / 10;
}

function usablePageText(pageTexts: Map<string, string> | undefined, articleId: string): string {
  const text = String(pageTexts?.get(articleId) || '').trim().slice(0, PAGE_TEXT_COMPARE_CHARS);
  return text.length >= MIN_PAGE_TEXT_CHARS ? text : '';
}

export function findSyndicationCandidates(
  articles: NewsArticle[],
  limit = 20,
  pageTexts?: Map<string, string>,
): SyndicationCandidate[] {
  const pool = articles
    .filter((article) => article.isExternal !== false && article.title && article.sourceUrl)
    .slice(0, 500)
    .map((article) => prepareCandidate(article, pageTexts));
  const out: SyndicationCandidate[] = [];
  for (let i = 0; i < pool.length; i += 1) {
    for (let j = i + 1; j < pool.length; j += 1) {
      const a = pool[i];
      const b = pool[j];
      // 标题相似度先算：绝大多数文章对在这一步就被排除，无需再做正文 bigram 比较。
      const titleSimilarity = preparedTitleSimilarity(a, b);
      const pageA = a.pageGrams;
      const pageB = b.pageGrams;
      const textBasis: TextBasis = pageA && pageB ? 'page_text' : 'excerpt';
      let textSimilarity = -1;
      const excerptSimilarity = () =>
        (textSimilarity < 0
          ? (textSimilarity =
              pageA && pageB
                ? overlapOfGrams(pageA, pageB)
                : overlapOfGrams(a.excerptGrams, b.excerptGrams))
          : textSimilarity);
      let signal: SyndicationSignal | null = null;
      let confirmed = false;
      let note = '';

      if (a.canonicalUrl && a.canonicalUrl === b.canonicalUrl) {
        signal = 'duplicate_url';
        confirmed = true;
        note = '规范化 URL 完全相同。';
      } else if (a.groupKey === b.groupKey && a.groupKnown) {
        if (titleSimilarity < 0.65 && excerptSimilarity() < 0.7) continue;
        signal = 'known_same_group';
        confirmed = true;
        note = `已登记为同一来源集团：${a.groupLabel}。`;
      } else if (titleSimilarity >= 0.9) {
        signal = 'same_headline';
        note = '标题高度一致，可能为同题报道、转载或同源稿件，尚未确认授权关系。';
      } else if (titleSimilarity >= 0.45 && excerptSimilarity() >= 0.78) {
        signal = 'likely_text_reuse';
        note = textBasis === 'page_text'
          ? '已保存正文开头高度重合，可能存在复用，不能据此认定转载或版权关系。'
          : '标题和摘要文本高度重合，可能存在复用，不能据此认定转载或版权关系。';
      }

      if (!signal) continue;
      const timeA = articleSortTime(a.article);
      const timeB = articleSortTime(b.article);
      out.push({
        id: `${a.id}:${b.id}`,
        signal,
        confirmed,
        articleA: { id: a.id, title: a.article.title, sourceName: a.article.sourceName, sourceUrl: a.article.sourceUrl },
        articleB: { id: b.id, title: b.article.title, sourceName: b.article.sourceName, sourceUrl: b.article.sourceUrl },
        titleSimilarity: Math.round(titleSimilarity * 100),
        textSimilarity: Math.round(Math.max(0, excerptSimilarity()) * 100),
        textBasis,
        timeDeltaHours: timeA && timeB ? hoursBetween(timeA, timeB) : null,
        note,
      });
    }
  }
  return out
    .sort((a, b) =>
      signalPriority(b.signal) - signalPriority(a.signal) ||
      b.textSimilarity - a.textSimilarity ||
      b.titleSimilarity - a.titleSimilarity
    )
    .slice(0, limit);
}

/**
 * 预计算每篇文章的规范 URL、来源集团、标题/摘要 bigram。
 * 传播图是 O(n²) 比较，旧实现把 URL 解析、来源分组和 bigram 重建放在内层循环里，
 * 500 篇会产生约 12.5 万次重复计算（实测 13.5 秒），这里收敛为每篇一次。
 */
type PreparedCandidate = {
  article: NewsArticle;
  id: string;
  canonicalUrl: string;
  groupKey: string;
  groupKnown: boolean;
  groupLabel: string;
  titleNorm: string;
  titleGrams: Map<string, number>;
  excerptGrams: Map<string, number>;
  pageGrams: Map<string, number> | null;
};

function prepareCandidate(article: NewsArticle, pageTexts?: Map<string, string>): PreparedCandidate {
  const group = sourceGroupInfo(article.sourceName, article.sourceUrl);
  const pageText = usablePageText(pageTexts, article.id);
  const titleNorm = normalizeHeadline(article.title || '');
  return {
    article,
    id: article.id,
    canonicalUrl: canonicalUrl(article.sourceUrl),
    groupKey: sourceGroupKey(article.sourceName, article.sourceUrl),
    groupKnown: group.known,
    groupLabel: group.label,
    titleNorm,
    titleGrams: bigrams(titleNorm),
    excerptGrams: bigrams(
      normalizeHeadline(`${article.title || ''}${article.subtitle || ''}${article.summary || ''}`)
    ),
    pageGrams: pageText ? bigrams(normalizeHeadline(pageText)) : null,
  };
}

function overlapOfGrams(left: Map<string, number>, right: Map<string, number>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  let union = 0;
  for (const [gram, count] of left) {
    const other = right.get(gram) || 0;
    intersection += Math.min(count, other);
    union += Math.max(count, other);
  }
  for (const [gram, count] of right) {
    if (!left.has(gram)) union += count;
  }
  return union ? intersection / union : 0;
}

/** 与 headlineSimilarity 同口径，但复用预计算的规范化标题与 bigram。 */
function preparedTitleSimilarity(left: PreparedCandidate, right: PreparedCandidate): number {
  if (!left.titleNorm || !right.titleNorm) return 0;
  if (left.titleNorm === right.titleNorm) return 1;
  const shorter = left.titleNorm.length <= right.titleNorm.length ? left.titleNorm : right.titleNorm;
  const longer = left.titleNorm.length > right.titleNorm.length ? left.titleNorm : right.titleNorm;
  if (shorter.length >= 8 && longer.includes(shorter)) return 0.88;
  return overlapOfGrams(left.titleGrams, right.titleGrams);
}

/** 传播图节点 */
export interface SyndicationNode {
  id: string;
  title: string;
  sourceName: string;
  sourceUrl?: string;
  publishedAt: number;
  sourceGroup?: string;
}

/** 传播图边（有向：from=首发，to=跟进） */
export interface SyndicationEdge {
  from: string;
  to: string;
  signal: SyndicationSignal;
  confirmed: boolean;
  titleSimilarity: number;
  textSimilarity: number;
  textBasis: TextBasis;
  timeDeltaHours: number;
  note: string;
}

/** 传播链（首尾相连的路径） */
export interface SyndicationChain {
  nodes: string[];
  earliestAt: number;
  latestAt: number;
  spanHours: number;
  sourceCount: number;
}

export interface SyndicationGraph {
  nodes: SyndicationNode[];
  edges: SyndicationEdge[];
  chains: SyndicationChain[];
  meta: {
    pageTextCount: number;
    note: string;
  };
}

/**
 * 从语料构建通讯社/转载传播图。
 * 按发布时间确定传播方向（早→晚），聚合为传播链。
 * 局限：文本相似不等于授权转载；时间早不一定是首发（可能是不同信源同时报道）。
 */
export function buildSyndicationGraph(
  articles: NewsArticle[],
  limit = 50,
  pageTexts?: Map<string, string>,
): SyndicationGraph {
  const pool = articles
    .filter((article) => article.isExternal !== false && article.title && article.sourceUrl)
    .slice(0, 500);
  const pageTextCount = pool.filter((article) => usablePageText(pageTexts, article.id)).length;
  const byId = new Map(articles.map((article) => [article.id, article]));
  const candidates = findSyndicationCandidates(articles, limit, pageTexts);
  const nodeMap = new Map<string, SyndicationNode>();
  const edges: SyndicationEdge[] = [];

  for (const c of candidates) {
    const timeA = articleSortTime(byId.get(c.articleA.id) as NewsArticle);
    const timeB = articleSortTime(byId.get(c.articleB.id) as NewsArticle);
    if (!timeA || !timeB) continue;

    // 确定方向：时间早的为 from（疑似首发），时间晚的为 to（跟进）
    const aFirst = timeA <= timeB;
    const fromArticle = aFirst ? c.articleA : c.articleB;
    const toArticle = aFirst ? c.articleB : c.articleA;
    const fromTime = aFirst ? timeA : timeB;
    const toTime = aFirst ? timeB : timeA;
    const deltaHours = hoursBetween(fromTime, toTime);

    const fromFull = byId.get(fromArticle.id);
    const toFull = byId.get(toArticle.id);
    if (fromFull) {
      nodeMap.set(fromArticle.id, {
        id: fromArticle.id, title: fromArticle.title, sourceName: fromArticle.sourceName,
        sourceUrl: fromArticle.sourceUrl, publishedAt: fromTime,
        sourceGroup: sourceGroupInfo(fromArticle.sourceName, fromArticle.sourceUrl).label,
      });
    }
    if (toFull) {
      nodeMap.set(toArticle.id, {
        id: toArticle.id, title: toArticle.title, sourceName: toArticle.sourceName,
        sourceUrl: toArticle.sourceUrl, publishedAt: toTime,
        sourceGroup: sourceGroupInfo(toArticle.sourceName, toArticle.sourceUrl).label,
      });
    }

    edges.push({
      from: fromArticle.id, to: toArticle.id,
      signal: c.signal, confirmed: c.confirmed,
      titleSimilarity: c.titleSimilarity, textSimilarity: c.textSimilarity,
      textBasis: c.textBasis,
      timeDeltaHours: deltaHours, note: c.note,
    });
  }

  // 聚合传播链：用并查集找连通分量，再按时间排序为路径
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    if (!parent.has(x)) parent.set(x, x);
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const e of edges) union(e.from, e.to);

  const groups = new Map<string, string[]>();
  for (const node of nodeMap.keys()) {
    const root = find(node);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(node);
  }

  const chains: SyndicationChain[] = [];
  for (const [root, members] of groups) {
    if (members.length < 2) continue;
    const sorted = members
      .map((id) => nodeMap.get(id)!)
      .filter((n) => n)
      .sort((a, b) => a.publishedAt - b.publishedAt);
    const sourceSet = new Set(sorted.map((n) => n.sourceGroup || n.sourceName));
    chains.push({
      nodes: sorted.map((n) => n.id),
      earliestAt: sorted[0].publishedAt,
      latestAt: sorted[sorted.length - 1].publishedAt,
      spanHours: hoursBetween(sorted[0].publishedAt, sorted[sorted.length - 1].publishedAt),
      sourceCount: sourceSet.size,
    });
  }
  chains.sort((a, b) => b.sourceCount - a.sourceCount || b.spanHours - a.spanHours);

  return {
    nodes: [...nodeMap.values()].sort((a, b) => a.publishedAt - b.publishedAt),
    edges,
    chains: chains.slice(0, 20),
    meta: {
      pageTextCount,
      note: pageTextCount > 0
        ? `其中 ${pageTextCount} 篇有已保存正文，双方都有正文时按正文前 ${PAGE_TEXT_COMPARE_CHARS} 字比较。到达更早只表示记录时间更早，不是首发证明。`
        : '当前没有可用的来源正文快照，文本重合只比较标题和摘要。到达更早只表示记录时间更早，不是首发证明。',
    },
  };
}

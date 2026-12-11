import type { CanonicalCategory } from './categoryClassifier';
import { getArticleCanonicalCategory } from './categoryClassifier';
import { articleSortTime } from './articleTime';
import { NEWS_RELATION_TAGS } from './newsRelations';
import { SECTOR_TAXONOMY, keywordMatches } from './sectorTaxonomy';
import type { NewsArticle } from '../types';

export type NewsRequestSort = 'relevance' | 'latest';

export interface NewsRequestSpec {
  rawPrompt: string;
  count: number;
  days: number;
  category: CanonicalCategory | null;
  terms: string[];
  sourceNames: string[];
  sort: NewsRequestSort;
}

export interface NewsRequestMatch {
  article: NewsArticle;
  score: number;
  matchedTerms: string[];
  reasons: string[];
}

export interface NewsRequestResult {
  spec: NewsRequestSpec;
  items: NewsRequestMatch[];
  candidateCount: number;
  sourceCounts: Array<{ name: string; count: number }>;
  categoryCounts: Array<{ name: string; count: number }>;
  notice: string | null;
}

const CHINESE_NUMBERS: Record<string, number> = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

const FILLER_PATTERN = /给我|帮我|请|帮忙|找出|找一下|找|我要|想看|想找|看看|看一看|整理|生成|一下|关于|相关|有关|新闻|消息|报道|资讯|最近|近期|今天|今日|这两天|这几天|本周|这周|过去|之内|以内|以内|条|篇|则|重点|关注|需要|附上|附带|来源|优先|适合|我/g;

const SOURCE_ALIASES: Record<string, string> = {
  IT之家: 'ithome.com',
  ithome: 'ithome.com',
  OpenAI: 'openai.com',
  GitHub: 'github.blog',
  Cloudflare: 'blog.cloudflare.com',
  arXiv: 'arxiv.org',
  美联储: 'federalreserve.gov',
  SEC: 'sec.gov',
  美国证监会: 'sec.gov',
};

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function parseNumber(value: string | undefined): number | null {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number(value);
  return CHINESE_NUMBERS[value] ?? null;
}

function detectCategory(prompt: string): CanonicalCategory | null {
  if (/(?:\bAI\b|人工智能|大模型|生成式|智能体|Agent|LLM|机器学习|推理模型)/i.test(prompt)) return 'AI';
  if (/(?:财经|金融|股市|股票|利率|降息|汇率|通胀|美联储|财报|基金|债券)/i.test(prompt)) return '财经';
  if (/(?:教育|学校|高校|大学|学生|课程|考试|教研|EdTech)/i.test(prompt)) return '教育';
  if (/(?:IT|软件|互联网|云计算|开源|数据库|网络安全|开发者)/i.test(prompt)) return 'IT';
  if (/(?:科技|芯片|半导体|硬件|机器人|新能源|量子|航天|电池|供应链|制造)/i.test(prompt)) return '科技';
  return null;
}

function detectDays(prompt: string): number {
  const explicit = prompt.match(/(?:最近|近|过去|这)?\s*(\d{1,3}|[一二两三四五六七八九十])\s*(?:天|日|个自然日)/);
  const explicitNumber = explicit ? parseNumber(explicit[1]) : null;
  if (explicitNumber && explicitNumber > 0) return Math.min(90, explicitNumber);

  if (/(?:今天|今日|24\s*小时|二十四小时)/i.test(prompt)) return 1;
  if (/(?:本周|这周|一周|最近七天|近七天|7天|七天)/i.test(prompt)) return 7;
  if (/(?:本月|一个月|30天|三十天)/i.test(prompt)) return 30;
  return 7;
}

function detectCount(prompt: string): number {
  const match = prompt.match(/(?:给我|我要|要|来|出|整理|生成)?\s*(\d{1,2}|[一二两三四五六七八九十])\s*(?:条|篇|则)/);
  const parsed = match ? parseNumber(match[1]) : null;
  return Math.max(1, Math.min(12, parsed || 5));
}

function detectSort(prompt: string): NewsRequestSort {
  return /(?:最新|最近发生|按时间|时效)/.test(prompt) ? 'latest' : 'relevance';
}

function detectSourceNames(prompt: string, articles: NewsArticle[]): string[] {
  const lowerPrompt = prompt.toLowerCase();
  const sourceNames = uniqueStrings(articles.map((article) => String(article.sourceName || '')));
  const hits = sourceNames.filter((name) => lowerPrompt.includes(name.toLowerCase()));
  for (const [alias, sourceName] of Object.entries(SOURCE_ALIASES)) {
    if (lowerPrompt.includes(alias.toLowerCase())) hits.push(sourceName);
  }
  return uniqueStrings(hits);
}

function extractTerms(prompt: string): string[] {
  const lowerPrompt = prompt.toLowerCase();
  const knownTerms = [
    ...SECTOR_TAXONOMY.flatMap((sector) => sector.keywords),
    ...NEWS_RELATION_TAGS.flatMap((relation) => relation.keywords),
  ]
    .filter((term) => term.length >= 2 && keywordMatches(lowerPrompt, term))
    .map((term) => term.trim());

  const quoted = [...prompt.matchAll(/[「“"']([^」”"']{2,40})[」”"']/g)]
    .map((match) => match[1].trim())
    .filter(Boolean);
  const latin = prompt.match(/[A-Za-z][A-Za-z0-9+.#-]{1,}/g) || [];

  const cleanedSegments = prompt
    .replace(FILLER_PATTERN, ' ')
    .split(/[，,。；;、!?！？\s]+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length >= 2 && !/^(?:\d+|[一二两三四五六七八九十]+)$/.test(segment));

  const segmentTerms = cleanedSegments.flatMap((segment) => {
    const chineseRuns = segment.match(/[\u3400-\u9fff]{2,12}/g) || [];
    return [...chineseRuns, ...(segment.match(/[A-Za-z][A-Za-z0-9+.#-]{1,}/g) || [])];
  });

  return uniqueStrings([...knownTerms, ...quoted, ...latin, ...segmentTerms])
    .filter((term) => term.length >= 2 && term.length <= 40)
    .sort((left, right) => right.length - left.length)
    .slice(0, 12);
}

export function parseNewsRequest(prompt: string, articles: NewsArticle[] = []): NewsRequestSpec {
  const rawPrompt = String(prompt || '').trim();
  return {
    rawPrompt,
    count: detectCount(rawPrompt),
    days: detectDays(rawPrompt),
    category: detectCategory(rawPrompt),
    terms: extractTerms(rawPrompt),
    sourceNames: detectSourceNames(rawPrompt, articles),
    sort: detectSort(rawPrompt),
  };
}

function articleText(article: NewsArticle): string {
  const coreLogic = article.coreLogic
    ? [article.coreLogic.essence, ...(article.coreLogic.points || []), article.coreLogic.counterIntuitive]
    : [];
  return [
    article.title,
    article.subtitle,
    article.summary,
    article.oneSentenceVerdict,
    ...(article.tags || []),
    ...coreLogic,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function termMatches(text: string, term: string): boolean {
  return keywordMatches(text, term);
}

function buildMatch(article: NewsArticle, spec: NewsRequestSpec, now: number): NewsRequestMatch | null {
  if (spec.category && getArticleCanonicalCategory(article) !== spec.category) return null;
  const sourceName = String(article.sourceName || '').toLowerCase();
  if (spec.sourceNames.length > 0 && !spec.sourceNames.some((source) => sourceName.includes(source.toLowerCase()))) {
    return null;
  }

  const ts = articleSortTime(article);
  if (!ts || ts > now || now - ts > spec.days * 24 * 3600 * 1000) return null;

  const text = articleText(article);
  if (!text.trim()) return null;
  const matchedTerms = spec.terms.filter((term) => termMatches(text, term));
  if (spec.terms.length > 0 && matchedTerms.length === 0) return null;

  const title = String(article.title || '').toLowerCase();
  const tags = (article.tags || []).join(' ').toLowerCase();
  const titleHits = matchedTerms.filter((term) => termMatches(title, term)).length;
  const tagHits = matchedTerms.filter((term) => termMatches(tags, term)).length;
  const sourceBoost = spec.sourceNames.length > 0 ? 18 : 0;
  const recencyHours = (now - ts) / (60 * 60 * 1000);
  const recencyBoost = Math.max(0, 8 - Math.min(8, Math.floor(recencyHours / 24)));
  const reasons = [
    ...(titleHits > 0 ? ['标题命中'] : []),
    ...(tagHits > 0 ? ['标签命中'] : []),
    ...(matchedTerms.length > 0 ? [`命中 ${matchedTerms.length} 个需求词`] : ['符合时间窗口']),
    ...(spec.category ? [`分类为 ${spec.category}`] : []),
  ];

  return {
    article,
    score: matchedTerms.length * 24 + titleHits * 16 + tagHits * 10 + sourceBoost + recencyBoost,
    matchedTerms,
    reasons: uniqueStrings(reasons).slice(0, 5),
  };
}

function dedupeByTitle(matches: NewsRequestMatch[]): NewsRequestMatch[] {
  const seen = new Set<string>();
  return matches.filter((match) => {
    const key = String(match.article.title || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function diversify(matches: NewsRequestMatch[], limit: number): NewsRequestMatch[] {
  const picked: NewsRequestMatch[] = [];
  const perSource = new Map<string, number>();
  const maxPerSource = Math.max(1, Math.floor(limit / 2));

  for (const match of matches) {
    const source = String(match.article.sourceName || '未标注来源');
    const count = perSource.get(source) || 0;
    if (count >= maxPerSource) continue;
    picked.push(match);
    perSource.set(source, count + 1);
    if (picked.length >= limit) return picked;
  }

  for (const match of matches) {
    if (picked.some((item) => item.article.id === match.article.id)) continue;
    picked.push(match);
    if (picked.length >= limit) break;
  }
  return picked;
}

function countBy<T>(items: T[], getKey: (item: T) => string): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = getKey(item) || '未标注';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((left, right) => right.count - left.count);
}

export function buildNewsRequestResult(
  articles: NewsArticle[],
  prompt: string,
  now = Date.now()
): NewsRequestResult {
  const spec = parseNewsRequest(prompt, articles);
  const candidates = articles
    .map((article) => buildMatch(article, spec, now))
    .filter((match): match is NewsRequestMatch => Boolean(match));

  const sorted = candidates.slice().sort((left, right) => {
    if (spec.sort === 'latest') {
      return articleSortTime(right.article) - articleSortTime(left.article);
    }
    if (right.score !== left.score) return right.score - left.score;
    return articleSortTime(right.article) - articleSortTime(left.article);
  });
  const matches = diversify(dedupeByTitle(sorted), spec.count);

  let notice: string | null = null;
  if (matches.length === 0) {
    notice = '当前可见语料中没有满足条件的新闻；没有用模型补充不存在的报道。';
  } else if (matches.length < spec.count) {
    notice = `当前可见语料只找到 ${matches.length} 条符合条件，未凑满 ${spec.count} 条。`;
  } else if (spec.terms.length === 0) {
    notice = '未识别出具体主题词，当前按时间窗口和分类整理；建议补充主题后再试。';
  }

  return {
    spec,
    items: matches,
    candidateCount: candidates.length,
    sourceCounts: countBy(matches, (match) => String(match.article.sourceName || '')),
    categoryCounts: countBy(matches, (match) => getArticleCanonicalCategory(match.article)),
    notice,
  };
}


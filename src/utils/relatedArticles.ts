// 本地相关文章匹配：BM25 字段化检索 + 多维上下文召回。
// 纯本地零 AI 成本；结果仍只代表词项/维度相关性，不代表事实关联。

import { rankDocumentsBM25 } from './textRetrieval';
import { extractRoleEntities } from './roleEntities';

export interface ArticleLike {
  id: string;
  title?: string;
  summary?: string;
  sourceName?: string;
  sourceUrl?: string;
  publishedAt?: string | null;
  date?: string;
  entityMentions?: Array<{ name?: string; type?: string } | string>;
  tags?: string[];
  category?: string;
}

/** 找到与 article 最相关的其他文章（BM25，多余项由调用方截断）。 */
export function findRelatedArticles<T extends ArticleLike>(
  article: ArticleLike,
  pool: readonly T[],
  topN = 4
): T[] {
  const candidates = pool.filter((item) => item.id !== article.id);
  const ranked = rankDocumentsBM25(
    `${article.title || ''} ${article.summary || ''}`,
    candidates.map((item) => ({
      ...item,
      title: item.title || '',
      body: item.summary || '',
    })),
    topN,
    1.2
  );
  // 无足够相似结果时返回空，避免硬编码/弱匹配把无关文章（如 Wine/Linux）挂到时间线旁
  return ranked.map((item) => item.document);
}

export interface ContextualArticle<T> {
  article: T;
  score: number;
  reasons: string[];
}

interface ThemeDimension {
  label: string;
  keywords: string[];
}

/** 相关阅读的四个衍生维度：IP、主创、厂牌/机构、行业主题。 */
const THEME_DIMENSIONS: ThemeDimension[] = [
  {
    label: '游戏 IP 改编',
    keywords: ['游戏改编', '游戏 IP', '游戏IP', '影视改编', '改编权', '游戏电影', '游戏影视化', '游戏改编权'],
  },
  {
    label: '影视工业',
    keywords: ['票房', '制片', '上映', '电影发行', '全球发行', '发行权', '流媒体', '剧集', '好莱坞', '影视'],
  },
  {
    label: '资本与预算',
    keywords: ['制作成本', '预算', '融资', '估值', '厂牌', '制片厂', '工作室'],
  },
];

function entityName(item: { name?: string; type?: string } | string): string {
  return typeof item === 'string' ? item.trim() : String(item?.name || '').trim();
}

function entityType(item: { name?: string; type?: string } | string): string {
  return typeof item === 'string' ? '' : String(item?.type || '').toLowerCase();
}

function extractFranchiseTerms(text: string): string[] {
  const terms = new Set<string>();
  for (const match of String(text || '').matchAll(/《([^》]{2,40})》/g)) {
    const term = match[1].trim();
    if (term) terms.add(term);
  }
  return [...terms].slice(0, 6);
}

/**
 * 多维上下文召回：不只按标题做 BM25，还会沿“同 IP / 同主创 / 同厂牌 / 同行业主题”
 * 四个维度召回背景阅读。结果仍只是候选，不代表事实关联。
 */
export function findContextualArticles<T extends ArticleLike>(
  article: ArticleLike,
  pool: readonly T[],
  topN = 4
): ContextualArticle<T>[] {
  const sourceText = `${article.title || ''}\n${article.summary || ''}`;
  const franchises = extractFranchiseTerms(sourceText);
  const roleEntities = extractRoleEntities(sourceText).map((item) => item.name);
  const mentionedEntities = Array.isArray(article.entityMentions)
    ? article.entityMentions.map(entityName).filter(Boolean)
    : [];
  const people = Array.from(new Set([...roleEntities, ...mentionedEntities])).slice(0, 8);
  const companies = Array.from(
    new Set(
      (Array.isArray(article.entityMentions) ? article.entityMentions : [])
        .filter((item) => /company|org|企业|公司|机构/i.test(entityType(item)))
        .map(entityName)
        .filter(Boolean)
    )
  ).slice(0, 8);

  const candidates = pool.filter((item) => item.id !== article.id);
  const query = [
    sourceText,
    ...franchises,
    ...people,
    ...companies,
    ...THEME_DIMENSIONS.flatMap((theme) => theme.keywords),
  ].join(' ');
  const ranked = rankDocumentsBM25(
    query,
    candidates.map((item) => ({
      ...item,
      title: item.title || '',
      body: item.summary || '',
    })),
    Math.max(topN * 4, 16),
    1.2
  );
  const rankIndex = new Map<string, number>();
  ranked.forEach((item, index) => rankIndex.set(String(item.document.id), index));

  const scored: ContextualArticle<T>[] = [];
  for (const candidate of candidates) {
    const text = `${candidate.title || ''}\n${candidate.summary || ''}`;
    let score = 0;
    let strongScore = 0;
    let themeCount = 0;
    const reasons: string[] = [];

    for (const franchise of franchises) {
      if (text.includes(franchise)) {
        score += 8;
        strongScore += 8;
        reasons.push(`同 IP《${franchise}》`);
      }
    }
    for (const person of people) {
      if (person.length >= 2 && text.includes(person)) {
        score += 6;
        strongScore += 6;
        reasons.push(`同主创 ${person}`);
      }
    }
    for (const company of companies) {
      if (company.length >= 2 && text.includes(company)) {
        score += 4;
        strongScore += 4;
        reasons.push(`同厂牌/机构 ${company}`);
      }
    }
    for (const theme of THEME_DIMENSIONS) {
      if (theme.keywords.some((keyword) => text.includes(keyword))) {
        score += 3;
        themeCount += 1;
        reasons.push(theme.label);
      }
    }

    const index = rankIndex.get(String(candidate.id));
    if (index !== undefined) score += Math.max(0, 3 - index * 0.5);
    // 没有强关联（同 IP/主创/厂牌）时，至少命中两个独立主题，避免“发行/工作室”单词误召回。
    if (score < 3 || (strongScore === 0 && themeCount < 2)) continue;
    scored.push({ article: candidate, score, reasons: Array.from(new Set(reasons)).slice(0, 3) });
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, topN);
}

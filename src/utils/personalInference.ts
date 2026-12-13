import type { KnowledgeItem, NewsArticle } from '../types';
import { articleSortTime } from './articleTime';
import {
  buildEvidenceProfile,
  headlineSimilarity,
  type EvidenceStatus,
} from './evidenceProfile';

export type PersonalSeedOrigin = 'knowledge' | 'bookmark';

export interface PersonalInferenceSeed {
  id: string;
  origin: PersonalSeedOrigin;
  articleId?: string;
  title: string;
  category: string;
  tags: string[];
  verdict: string;
  createdAt: string;
  article?: NewsArticle;
  knowledge?: KnowledgeItem;
}

export type PersonalInferenceRelation = 'same_entity' | 'shared_mechanism' | 'same_theme';

export interface PersonalInferenceLink {
  article: NewsArticle;
  relation: PersonalInferenceRelation;
  reasons: string[];
  score: number;
  evidenceStatus: EvidenceStatus;
  evidenceLabel: string;
}

export interface PersonalInferenceResult {
  links: PersonalInferenceLink[];
  questions: string[];
}

const GENERIC_TAGS = new Set([
  'ai',
  '人工智能',
  '科技',
  '财经',
  '资讯',
  '行业',
  '全球',
  '深度研判',
  '综合战略',
]);

function clean(value: unknown): string {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function cleanTag(value: string): string {
  return clean(value).replace(/^#+/, '');
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function seedTime(seed: PersonalInferenceSeed): number {
  if (seed.article) {
    const articleTime = articleSortTime(seed.article);
    if (articleTime > 0) return articleTime;
  }
  const knowledgeTime = Date.parse(seed.createdAt);
  return Number.isFinite(knowledgeTime) ? knowledgeTime : 0;
}

function entityNames(article?: NewsArticle): string[] {
  if (!article?.entityMentions?.length) return [];
  return unique(article.entityMentions.map((entity) => clean(entity.name)).filter((name) => name.length >= 2));
}

function meaningfulTags(tags: string[]): string[] {
  return unique(tags.map(cleanTag).filter((tag) => tag.length >= 2 && !GENERIC_TAGS.has(tag)));
}

function relationLabel(relation: PersonalInferenceRelation): string {
  if (relation === 'same_entity') return '共同主体';
  if (relation === 'shared_mechanism') return '共同机制';
  return '同主题线索';
}

/** 从收藏与知识库构建个人材料池；知识库条目优先于同一篇文章的收藏记录。 */
export function buildPersonalInferenceSeeds(
  knowledgeItems: KnowledgeItem[],
  bookmarkedArticles: NewsArticle[],
  articles: NewsArticle[]
): PersonalInferenceSeed[] {
  const articleById = new Map(articles.map((article) => [article.id, article]));
  const seeds: PersonalInferenceSeed[] = [];
  const claimedArticleIds = new Set<string>();
  const claimedTitles = new Set<string>();

  for (const item of knowledgeItems) {
    const article = item.articleId ? articleById.get(item.articleId) : undefined;
    if (item.articleId) claimedArticleIds.add(item.articleId);
    claimedTitles.add(clean(item.title));
    seeds.push({
      id: `knowledge:${item.id}`,
      origin: 'knowledge',
      articleId: item.articleId,
      title: item.title,
      category: item.category || '综合战略',
      tags: meaningfulTags(item.tags || []),
      verdict: item.oneSentenceVerdict || item.keyTakeaways?.[0] || item.title,
      createdAt: item.createdAt,
      article,
      knowledge: item,
    });
  }

  for (const article of bookmarkedArticles) {
    if (claimedArticleIds.has(article.id) || claimedTitles.has(clean(article.title))) continue;
    claimedArticleIds.add(article.id);
    claimedTitles.add(clean(article.title));
    seeds.push({
      id: `bookmark:${article.id}`,
      origin: 'bookmark',
      articleId: article.id,
      title: article.title,
      category: article.category || '综合战略',
      tags: meaningfulTags(article.tags || []),
      verdict: article.oneSentenceVerdict || article.summary || article.title,
      createdAt: article.publishedAt || article.sourceDate || article.date || '',
      article,
    });
  }

  return seeds.sort((left, right) => seedTime(right) - seedTime(left) || left.title.localeCompare(right.title, 'zh-CN'));
}

/**
 * 只返回当前语料中能被明确解释的关联。
 * 同题相似度、共同实体、共同标签与同一机制标签分别计分；没有证据交集时返回空列表。
 */
export function derivePersonalInference(
  seed: PersonalInferenceSeed,
  articles: NewsArticle[],
  limit = 6
): PersonalInferenceResult {
  const seedEntities = new Set(entityNames(seed.article));
  const seedTags = new Set(seed.tags);
  const seedMechanisms = new Set((seed.article?.relationTags || []).map(clean));
  const seedCategory = clean(seed.category);

  const candidates = articles.flatMap((article) => {
    if (article.id === seed.articleId) return [];

    const candidateEntities = entityNames(article);
    const sharedEntities = candidateEntities.filter((entity) => seedEntities.has(entity));
    const sharedTags = meaningfulTags(article.tags || []).filter((tag) => seedTags.has(tag));
    const sharedMechanisms = (article.relationTags || [])
      .map(clean)
      .filter((tag) => tag && seedMechanisms.has(tag));
    const titleSimilarity = headlineSimilarity(seed.title, article.title);
    const sameCategory = Boolean(seedCategory && seedCategory === clean(article.category));

    const score =
      sharedEntities.length * 5
      + sharedTags.length * 2
      + sharedMechanisms.length * 3
      + (titleSimilarity >= 0.18 ? Math.round(titleSimilarity * 12) : 0)
      + (sameCategory ? 1 : 0);
    if (score < 4) return [];

    const reasons: string[] = [];
    if (sharedEntities.length > 0) reasons.push(`共同主体：${sharedEntities.slice(0, 3).join('、')}`);
    if (sharedMechanisms.length > 0) reasons.push(`共同机制：${sharedMechanisms.slice(0, 3).join('、')}`);
    if (sharedTags.length > 0) reasons.push(`共同标签：${sharedTags.slice(0, 3).join('、')}`);
    if (titleSimilarity >= 0.32) reasons.push(`标题事件相似度 ${Math.round(titleSimilarity * 100)}%`);
    if (reasons.length === 0) reasons.push(`同一赛道：${article.category}`);

    const relation: PersonalInferenceRelation = sharedEntities.length > 0
      ? 'same_entity'
      : sharedMechanisms.length > 0
        ? 'shared_mechanism'
        : 'same_theme';

    return [{
      article,
      relation,
      reasons,
      score,
    }];
  });

  const sortedLinks = candidates
    .sort((left, right) => right.score - left.score || articleSortTime(right.article) - articleSortTime(left.article))
    .slice(0, Math.max(1, limit))
    .map((candidate): PersonalInferenceLink => {
      const evidence = buildEvidenceProfile(candidate.article, articles);
      return {
        ...candidate,
        evidenceStatus: evidence.status,
        evidenceLabel: evidence.title,
      };
    });

  const questions: string[] = [];
  const topLink = sortedLinks[0];
  if (topLink) {
    questions.push(`《${topLink.article.title}》是否改变了“${seed.verdict}”成立的前提？`);
    questions.push(`${topLink.reasons[0]}是同一事件链，还是只是同时出现？需要什么时间顺序或原始材料来区分？`);
    // 问句按共享证据轴来问，措辞不再自造：单源缺的是第二个来源，多源缺的是逐字原文。
    if (topLink.evidenceStatus === 'single-source') {
      questions.push(`这条线索目前是“${topLink.evidenceLabel}”，补哪一个独立来源或原始文件后才能进入决策？`);
    } else if (topLink.evidenceStatus === 'corroborated') {
      questions.push(`这条线索已有“${topLink.evidenceLabel}”，但引文还没逐字核对——哪一份原文能把哪一句坐实？`);
    }
    const invalidation = seed.article?.logicTree?.variableWeights?.find((item) => item.impactDirection === 'down');
    questions.push(invalidation
      ? `若“${invalidation.name}”继续上升，原判断应在什么阈值处失效？`
      : '哪一项可观察信号出现时，应判定原判断失效而不是继续解释？');
  } else {
    questions.push('当前个人材料没有可解释的跨文章关联。需要补充哪一篇上游或下游材料？');
    questions.push(`“${seed.verdict}”依赖的核心主体或机制中，哪一项还没有可追溯证据？`);
  }

  return { links: sortedLinks, questions: unique(questions).slice(0, 5) };
}

export function personalRelationLabel(relation: PersonalInferenceRelation): string {
  return relationLabel(relation);
}

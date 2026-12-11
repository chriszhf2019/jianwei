import { NewsArticle } from '../types';
import { getArticleCanonicalCategory, type CanonicalCategory } from './categoryClassifier';
import { detectSectors, SECTOR_TAXONOMY } from './sectorTaxonomy';
import { primaryMentionRegion } from './mentionRegion';
import { detectNewsRelationTags, type NewsRelationTag } from './newsRelations';

export interface LocalDeterministicBrief {
  mode: 'local_deterministic';
  methodLabel: string;
  category: CanonicalCategory;
  sectors: string[];
  primaryRegion: string;
  relations: NewsRelationTag[];
  evidenceBasisLabel: '全文已抓取' | '仅 RSS 摘要 · 未抓全文';
  leadSentences: string[];
  disclaimer: string;
}

const SECTOR_LABEL_BY_ID = new Map(SECTOR_TAXONOMY.map((s) => [s.id, s.name]));

/**
 * 从已保存正文或摘要中提取最多 2 句实质性引导句（不改写、不拼接推断）。
 */
function extractLeadSentences(text: string): string[] {
  const cleaned = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/(?<=[。！？!?])\s*|(?<=\.)\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
  return parts.slice(0, 2);
}

/**
 * 无外部大模型 Key 时的「本地确定性简报」引擎：
 * 仅基于文章真实字段与本地规则词典生成结构化骨架，绝不编造 AI 结论。
 */
export function buildLocalDeterministicBrief(
  article: Partial<NewsArticle> & { title: string }
): LocalDeterministicBrief {
  const category = getArticleCanonicalCategory(article);
  const sectorIds = detectSectors(article);
  const sectors = sectorIds.map((id) => SECTOR_LABEL_BY_ID.get(id) || id);
  const regionInput = `${article.title || ''} ${article.summary || ''}`;
  const primaryRegion = primaryMentionRegion(regionInput) || '未明确地区';
  const relations = detectNewsRelationTags(article);

  const hasFullBody =
    article.contentBasis === 'full_article' ||
    String(article.content || '').trim().length >= 400;
  const evidenceBasisLabel = hasFullBody ? '全文已抓取' : '仅 RSS 摘要 · 未抓全文';

  const sourceText = hasFullBody && article.content ? article.content : article.summary || '';
  const leadSentences = extractLeadSentences(sourceText);

  return {
    mode: 'local_deterministic',
    methodLabel: '本地规则提取（非大模型）',
    category,
    sectors,
    primaryRegion,
    relations,
    evidenceBasisLabel,
    leadSentences,
    disclaimer: '当前未调用外部大模型，以上分类、赛道、地区与引导句均由本地规则直接从原文/摘要提取。',
  };
}

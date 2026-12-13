import type { NewsArticle } from '../types';
import type { EventBundle } from './decisionWorkflow';
import { getArticleCanonicalCategory } from './categoryClassifier';
import { getArticleRelationTags, NEWS_RELATION_TAGS } from './newsRelations';
import { tokenizeForRetrieval } from './textRetrieval';
import { eventEvidenceGrade } from './evidenceGrade';
import { compareByEvidence } from '../shared/judgmentVocabulary';

const DAY_MS = 24 * 3600 * 1000;

/** 通用词不进关键词：不指向任何具体主体，列出来只会制造「好像有洞察」的错觉 */
const GENERIC_TERMS = new Set([
  '公司', '市场', '今天', '今日', '表示', '认为', '发布', '宣布', '记者', '报道', '消息',
  '全球', '相关', '进行', '已经', '目前', '今年', '去年', '用户', '产品', '技术', '行业',
  '企业', '增长', '下降', '计划', '开始', '首次', '最新', '方面', '情况', '问题', '方式',
  '数据', '事件', '时间', '工作', '发展', '重要', '主要', '包括', '以及', '但是', '因为',
  '所以', '如果', '没有', '可以', '这个', '那个', '一个', '两个', '多个', '亿美元', '万元',
  '亿元', '发布会', '分析师', '研究', '报告', '预计', '超过', '达到', '以来', '同时',
]);

export interface TermCount {
  term: string;
  count: number;
}

/**
 * 从一段文本里取「指向具体主体」的词：英文单词、2–4 字中文片段。
 * 去掉通用词，并去掉被更长同频词包含的碎片（「欧盟委员会」入选就不再单列「欧盟」）。
 * 这是启发式，用于提示「今天大家在谈什么」，不是编辑选题。
 */
export function significantTerms(text: string, limit = 12): string[] {
  const counts = new Map<string, number>();
  for (const token of tokenizeForRetrieval(text)) {
    if (token.length < 2 || GENERIC_TERMS.has(token)) continue;
    counts.set(token, (counts.get(token) || 0) + 1);
  }
  const ordered = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .map(([term]) => term);
  const kept: string[] = [];
  for (const term of ordered) {
    if (kept.some((longer) => longer.includes(term))) continue;
    kept.push(term);
    if (kept.length >= limit) break;
  }
  return kept;
}

/** 今日关键词：先取文章自带标签（编辑给出的），不足时用标题/摘要里跨事件重复出现的词补齐 */
export function topKeywords(bundles: EventBundle[], limit = 10): TermCount[] {
  const tagDocs = new Map<string, number>();
  const termDocs = new Map<string, number>();
  for (const bundle of bundles) {
    const tags = new Set<string>();
    const terms = new Set<string>();
    for (const article of bundle.articles) {
      for (const raw of article.tags || []) {
        const tag = String(raw).trim();
        if (tag.length >= 2) tags.add(tag);
      }
      for (const term of significantTerms(`${article.title} ${article.summary || ''}`, 8)) terms.add(term);
    }
    for (const tag of tags) tagDocs.set(tag, (tagDocs.get(tag) || 0) + 1);
    for (const term of terms) {
      if (!tags.has(term)) termDocs.set(term, (termDocs.get(term) || 0) + 1);
    }
  }
  const picks: TermCount[] = [];
  const push = (term: string, count: number) => {
    if (picks.some((item) => item.term.includes(term) || term.includes(item.term))) return;
    picks.push({ term, count });
  };
  [...tagDocs.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .forEach(([term, count]) => {
      if (picks.length < limit) push(term, count);
    });
  [...termDocs.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .forEach(([term, count]) => {
      if (picks.length < limit) push(term, count);
    });
  return picks;
}

/** 领域分布：按事件的规范分类计数（每个事件算一次，不按文章数放大） */
export function domainDistribution(bundles: EventBundle[]): TermCount[] {
  const counts = new Map<string, number>();
  for (const bundle of bundles) {
    const category = getArticleCanonicalCategory(bundle.articles[0] || ({} as NewsArticle));
    counts.set(category, (counts.get(category) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([term, count]) => ({ term, count }))
    .sort((a, b) => b.count - a.count);
}

/** 关系领域分布：政策 / 监管 / 供应链 / 地缘 / 财报 / 公司事件，按事件去重计数 */
export function relationDistribution(bundles: EventBundle[]): TermCount[] {
  const labels = new Map(NEWS_RELATION_TAGS.map((definition) => [definition.id, definition.label]));
  const counts = new Map<string, number>();
  for (const bundle of bundles) {
    const ids = new Set<string>();
    for (const article of bundle.articles) {
      for (const id of getArticleRelationTags(article)) ids.add(id);
    }
    for (const id of ids) {
      const label = labels.get(id as (typeof NEWS_RELATION_TAGS)[number]['id']) || id;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([term, count]) => ({ term, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);
}

/** 影响范围分布：直接用文章标注的 全球 / 区域 / 特定行业 / 本地 */
export function impactDistribution(bundles: EventBundle[]): TermCount[] {
  const counts = new Map<string, number>();
  for (const bundle of bundles) {
    const seen = new Set<string>();
    for (const article of bundle.articles) {
      const scope = String(article.impactScope || '').trim();
      if (scope && !seen.has(scope)) {
        seen.add(scope);
        counts.set(scope, (counts.get(scope) || 0) + 1);
      }
    }
  }
  return [...counts.entries()]
    .map(([term, count]) => ({ term, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);
}

/**
 * 前 N 件事：先按证据档位（共享证据轴，见 utils/evidenceGrade），同档内再看
 * 今日变化、报道量与相反说法。没有责任主体的条目（规则拼装 / 生成来源未记录）
 * 一律靠后——它回答的是"系统整理到哪一步"，不是"世界发生了什么"。
 *
 * 原来这里是 `independentSourceCount * 3` 的手调权重，等于第四份自造的证据强度算法；
 * 判据收敛后交回唯一引擎，避免同一个事实在排序里被再解释一遍。
 */
export function topEvents(bundles: EventBundle[], limit = 5): EventBundle[] {
  return bundles
    .map((bundle) => {
      const event = bundle.event;
      const assessment = eventEvidenceGrade(bundle);
      let score = Math.min(3, bundle.articles.length);
      if (event.state === 'changed') score += 2;
      if (assessment.contested) score += 1;
      return { bundle, assessment, score };
    })
    .sort(
      (a, b) =>
        compareByEvidence(a.assessment, b.assessment) ||
        b.score - a.score ||
        b.bundle.event.firstSeenAt.localeCompare(a.bundle.event.firstSeenAt)
    )
    .slice(0, limit)
    .map((entry) => entry.bundle);
}

export interface RelatedEvent {
  bundle: EventBundle;
  shared: string[];
}

/**
 * 与过去事件的关联：只看标题/摘要里指向具体主体的词是否重合。
 * 至少 3 个共同词，或 2 个长度 ≥3 的共同词，才算「可能相关」；只作线索，不构成因果。
 */
export function relatedPriorEvents(
  current: EventBundle,
  history: EventBundle[],
  options: { minAgeDays?: number; maxAgeDays?: number; limit?: number } = {}
): RelatedEvent[] {
  const { minAgeDays = 1, maxAgeDays = 30, limit = 2 } = options;
  const now = Date.now();
  const currentTerms = new Set(
    significantTerms(`${current.event.canonicalTitle} ${current.event.summary}`, 15)
  );
  if (currentTerms.size === 0) return [];
  const scored: Array<{ bundle: EventBundle; shared: string[]; score: number; time: number }> = [];
  for (const bundle of history) {
    if (bundle.event.id === current.event.id) continue;
    const time = Date.parse(bundle.event.firstSeenAt);
    if (!Number.isFinite(time)) continue;
    const ageDays = (now - time) / DAY_MS;
    if (ageDays < minAgeDays || ageDays > maxAgeDays) continue;
    const terms = new Set(
      significantTerms(`${bundle.event.canonicalTitle} ${bundle.event.summary}`, 15)
    );
    const shared = [...currentTerms].filter((term) => terms.has(term));
    const strong = shared.filter((term) => term.length >= 3);
    if (shared.length >= 3 || strong.length >= 2) {
      scored.push({ bundle, shared: shared.slice(0, 4), score: shared.length + strong.length, time });
    }
  }
  return scored
    .sort((a, b) => b.score - a.score || b.time - a.time)
    .slice(0, limit)
    .map((entry) => ({ bundle: entry.bundle, shared: entry.shared }));
}

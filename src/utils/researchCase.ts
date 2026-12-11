import type { NewsArticle } from '../types';
import type { EventBundle } from './decisionWorkflow';
import { articleSortTime } from './articleTime';
import { significantTerms } from './todayPanorama';

/**
 * 研究空间：把一条值得处理的变化（事件或共现候选）连同它的
 * 事件、文章、信源、时间范围、证据、未知项一起带走，
 * 后续在「做判断」里继续研究，而不是只剩一句标题。
 *
 * 说明：研究案保存在本机浏览器（localStorage），不冒充服务端数据。
 */

export type ResearchSignalType = 'change' | 'cooccurrence' | 'followup' | 'manual';

export const RESEARCH_SIGNAL_LABEL: Record<ResearchSignalType, string> = {
  change: '值得关注的变化',
  cooccurrence: '跨主题共现候选',
  followup: '判断后续证据',
  manual: '手动研究',
};

export interface ResearchEvidence {
  articleId: string;
  title: string;
  sourceName: string;
  /** 发布时间（ISO）；没有发布时间时为空 */
  publishedAt: string;
  url?: string;
  summary?: string;
}

export interface ResearchExplanation {
  /** 为什么出现：触发这条信号的真实依据 */
  why: string;
  /** 还缺什么：目前不能下结论的地方 */
  missing: string;
  /** 下一步：具体要查什么 */
  next: string;
}

export interface ResearchCaseDraft {
  title: string;
  question: string;
  signalType: ResearchSignalType;
  eventId?: string;
  eventIds: string[];
  articleIds: string[];
  sources: string[];
  timeRange: { from: string; to: string } | null;
  evidence: ResearchEvidence[];
  entities: string[];
  explanation: ResearchExplanation;
  unknowns: string[];
}

export interface ResearchCase extends ResearchCaseDraft {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: 'active' | 'archived';
  notes: string;
}

export const RESEARCH_CASES_KEY = 'jianwei:research-cases-v1';
export const RESEARCH_CASES_CHANGED_EVENT = 'jianwei:research-cases-changed';
/** 删除墓碑：防止已删的研究案在下次从服务器恢复时“复活”；90 天后自动清理 */
export const RESEARCH_CASE_TOMBSTONES_KEY = 'jianwei:research-cases-deleted-v1';
const TOMBSTONE_TTL_MS = 90 * 24 * 3600 * 1000;

function newId(): string {
  return `rc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

/** 只收能被当前界面安全渲染的字段，坏数据整条丢弃，不让页面崩 */
export function sanitizeResearchCase(raw: unknown): ResearchCase | null {
  if (!isRecord(raw)) return null;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const question = typeof raw.question === 'string' ? raw.question.trim() : '';
  if (!title && !question) return null;
  const signalType = raw.signalType as ResearchSignalType;
  if (!['change', 'cooccurrence', 'followup', 'manual'].includes(signalType)) return null;
  const evidence: ResearchEvidence[] = Array.isArray(raw.evidence)
    ? raw.evidence
        .filter(isRecord)
        .map((item) => ({
          articleId: String(item.articleId || ''),
          title: String(item.title || ''),
          sourceName: String(item.sourceName || ''),
          publishedAt: String(item.publishedAt || ''),
          url: typeof item.url === 'string' ? item.url : undefined,
          summary: typeof item.summary === 'string' ? item.summary : undefined,
        }))
        .filter((item) => item.articleId || item.title)
    : [];
  const timeRange = isRecord(raw.timeRange)
    ? { from: String(raw.timeRange.from || ''), to: String(raw.timeRange.to || '') }
    : null;
  const explanation = isRecord(raw.explanation)
    ? {
        why: String(raw.explanation.why || ''),
        missing: String(raw.explanation.missing || ''),
        next: String(raw.explanation.next || ''),
      }
    : { why: '', missing: '', next: '' };
  const now = new Date().toISOString();
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
    status: raw.status === 'archived' ? 'archived' : 'active',
    title: title || question,
    question: question || title,
    signalType,
    eventId: typeof raw.eventId === 'string' && raw.eventId ? raw.eventId : undefined,
    eventIds: Array.isArray(raw.eventIds) ? raw.eventIds.map(String).filter(Boolean) : [],
    articleIds: Array.isArray(raw.articleIds) ? raw.articleIds.map(String).filter(Boolean) : [],
    sources: Array.isArray(raw.sources) ? raw.sources.map(String).filter(Boolean) : [],
    timeRange,
    evidence,
    entities: Array.isArray(raw.entities) ? raw.entities.map(String).filter(Boolean) : [],
    explanation,
    unknowns: Array.isArray(raw.unknowns) ? raw.unknowns.map(String).filter(Boolean) : [],
    notes: typeof raw.notes === 'string' ? raw.notes : '',
  };
}

export function loadResearchCases(): ResearchCase[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(RESEARCH_CASES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeResearchCase)
      .filter((item): item is ResearchCase => item !== null)
      .sort((left, right) =>
        Date.parse(right.updatedAt) - Date.parse(left.updatedAt) || left.id.localeCompare(right.id)
      );
  } catch {
    return [];
  }
}

function notifyChange(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(RESEARCH_CASES_CHANGED_EVENT));
}

function readTombstones(): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(RESEARCH_CASE_TOMBSTONES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const cutoff = Date.now() - TOMBSTONE_TTL_MS;
    const next: Record<string, string> = {};
    for (const [id, deletedAt] of Object.entries(parsed as Record<string, unknown>)) {
      const time = Date.parse(String(deletedAt));
      if (id && Number.isFinite(time) && time >= cutoff) next[id] = String(deletedAt);
    }
    return next;
  } catch {
    return {};
  }
}

function writeTombstones(next: Record<string, string>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (Object.keys(next).length === 0) {
      window.localStorage.removeItem(RESEARCH_CASE_TOMBSTONES_KEY);
    } else {
      window.localStorage.setItem(RESEARCH_CASE_TOMBSTONES_KEY, JSON.stringify(next));
    }
  } catch {
    /* 存储不可用时墓碑失效，最多是删除案被服务器恢复 */
  }
}

function clearTombstone(id: string): void {
  const tombstones = readTombstones();
  if (!(id in tombstones)) return;
  delete tombstones[id];
  writeTombstones(tombstones);
}

export function saveResearchCase(caseItem: ResearchCase): ResearchCase[] {
  clearTombstone(caseItem.id);
  const cases = loadResearchCases();
  const next = [caseItem, ...cases.filter((item) => item.id !== caseItem.id)];
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(RESEARCH_CASES_KEY, JSON.stringify(next));
  }
  notifyChange();
  return next;
}

export function updateResearchCase(
  id: string,
  patch: Partial<Pick<ResearchCase, 'question' | 'notes' | 'status' | 'unknowns'>>
): ResearchCase[] {
  const cases = loadResearchCases();
  const next = cases.map((item) =>
    item.id === id ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item
  );
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(RESEARCH_CASES_KEY, JSON.stringify(next));
  }
  notifyChange();
  return next;
}

export function removeResearchCase(id: string): ResearchCase[] {
  const tombstones = readTombstones();
  tombstones[id] = new Date().toISOString();
  writeTombstones(tombstones);
  const next = loadResearchCases().filter((item) => item.id !== id);
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(RESEARCH_CASES_KEY, JSON.stringify(next));
  }
  notifyChange();
  return next;
}

/**
 * 登录后把服务器上的研究案并回本机：同 id 以 updatedAt 更新的一方为准；
 * 本机删掉的案（墓碑时间晚于服务器版本）不会被恢复。返回合并后的完整列表。
 */
export function mergeResearchCasesFromServer(serverCases: unknown): ResearchCase[] {
  const local = loadResearchCases();
  const tombstones = readTombstones();
  const merged = new Map(local.map((item) => [item.id, item]));
  const incoming = Array.isArray(serverCases)
    ? serverCases
        .map(sanitizeResearchCase)
        .filter((item): item is ResearchCase => item !== null)
    : [];
  const timeOf = (value: string | undefined) => {
    const time = Date.parse(String(value || ''));
    return Number.isFinite(time) ? time : 0;
  };
  for (const serverCase of incoming) {
    const deletedAt = tombstones[serverCase.id];
    if (deletedAt && timeOf(deletedAt) >= timeOf(serverCase.updatedAt)) continue;
    const existing = merged.get(serverCase.id);
    if (!existing || timeOf(serverCase.updatedAt) > timeOf(existing.updatedAt)) {
      merged.set(serverCase.id, serverCase);
    }
  }
  const next = [...merged.values()].sort(
    (left, right) =>
      Date.parse(right.updatedAt) - Date.parse(left.updatedAt) || left.id.localeCompare(right.id)
  );
  if (JSON.stringify(next) !== JSON.stringify(local)) {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(RESEARCH_CASES_KEY, JSON.stringify(next));
      } catch {
        /* 超出配额时保持原状，下次保存再试 */
      }
    }
    notifyChange();
  }
  return next;
}

/** 同一个事件已经建过研究案时返回它，避免重复建案 */
export function findResearchCaseForEvent(eventId: string): ResearchCase | undefined {
  return loadResearchCases().find((item) => item.status === 'active' && item.eventId === eventId);
}

/** 把 EventBundle 的真实字段转成研究案草稿；解释文字优先用调用方传入的已计算说明 */
export function buildBundleResearchDraft(
  bundle: EventBundle,
  overrides: Partial<ResearchExplanation> = {}
): ResearchCaseDraft {
  const articles = [...bundle.articles].sort((left, right) => articleSortTime(right) - articleSortTime(left));
  const evidence: ResearchEvidence[] = articles.slice(0, 12).map((article) => ({
    articleId: article.id,
    title: article.title || '',
    sourceName: article.sourceName || '',
    publishedAt: articleSortTime(article) ? new Date(articleSortTime(article)).toISOString() : '',
    url: article.sourceUrl,
    summary: article.summary,
  }));
  const times = articles.map(articleSortTime).filter((time) => time > 0);
  const timeRange =
    times.length > 0
      ? { from: new Date(Math.min(...times)).toISOString(), to: new Date(Math.max(...times)).toISOString() }
      : null;
  const sources = [...new Set(articles.map((article) => article.sourceName).filter(Boolean))];
  const entities = significantTerms(`${bundle.event.canonicalTitle} ${bundle.event.summary || ''}`, 6).slice(0, 4);
  const firstSource = sources[0] || '首个来源';
  return {
    title: bundle.event.canonicalTitle,
    question: `「${bundle.event.canonicalTitle}」接下来会怎么发展？什么信号能证实或推翻我的判断？`,
    signalType: 'change',
    eventId: bundle.event.id,
    eventIds: [bundle.event.id],
    articleIds: articles.map((article) => article.id),
    sources,
    timeRange,
    evidence,
    entities,
    explanation: {
      why:
        overrides.why ||
        `同一事件已有 ${articles.length} 篇报道，来自 ${bundle.event.independentSourceCount} 个独立来源${
          bundle.event.state === 'changed' ? '，关注期间又出现了新进展' : ''
        }。`,
      missing:
        overrides.missing ||
        bundle.event.delta.missingEvidence[0] ||
        '还缺对关键细节的逐条原文核验，以及第二个独立来源。',
      next:
        overrides.next ||
        `先核对「${firstSource}」的原文，再盯住事件时间线上的下一次更新。`,
    },
    unknowns: bundle.event.delta.contradictions.slice(0, 3),
  };
}

interface PairLike {
  id: string;
  title: string;
  articleIds: [string, string];
  articleTitles: [string, string];
  hiddenNexusTheme: string;
  signal: {
    sharedTags: string[];
    contentSimilarity: number;
    bothDeep: boolean;
    sources: [string, string];
  };
}

/**
 * 把一对「跨主题共现候选」转成研究案草稿。
 * 明确写清：这只是加权共现，不是因果；缺的是机制核验。
 */
export function buildPairResearchDraft(
  pair: PairLike,
  articles: NewsArticle[],
  overrides: Partial<ResearchExplanation> = {}
): ResearchCaseDraft {
  const articleById = new Map(articles.map((article) => [article.id, article]));
  const evidence: ResearchEvidence[] = pair.articleIds.map((id, index) => {
    const article = articleById.get(id);
    return {
      articleId: id,
      title: article?.title || pair.articleTitles[index] || '',
      sourceName: article?.sourceName || pair.signal.sources[index] || '',
      publishedAt: article && articleSortTime(article) ? new Date(articleSortTime(article)).toISOString() : '',
      url: article?.sourceUrl,
      summary: article?.summary,
    };
  });
  const times = evidence
    .map((item) => (item.publishedAt ? Date.parse(item.publishedAt) : NaN))
    .filter((time) => Number.isFinite(time));
  const sources = [...new Set(evidence.map((item) => item.sourceName).filter(Boolean))];
  const sharedTags = pair.signal.sharedTags.join('、');
  const entities = significantTerms(`${pair.title} ${pair.hiddenNexusTheme}`, 6).slice(0, 4);
  return {
    title: pair.hiddenNexusTheme || pair.title,
    question: `「${pair.hiddenNexusTheme}」这两个主题同时升温，是同一个变化，还是巧合？`,
    signalType: 'cooccurrence',
    eventIds: [],
    articleIds: [...pair.articleIds],
    sources,
    timeRange:
      times.length > 0
        ? { from: new Date(Math.min(...times)).toISOString(), to: new Date(Math.max(...times)).toISOString() }
        : null,
    evidence,
    entities,
    explanation: {
      why:
        overrides.why ||
        `两篇报道${sharedTags ? `共享标签「${sharedTags}」` : '主题相近'}，文本相似度 ${Math.round(
          pair.signal.contentSimilarity * 100
        )}%${pair.signal.bothDeep ? '，双方都有深层字段' : ''}。`,
      missing:
        overrides.missing ||
        `这只是加权共现，没有核验两件事是否存在同一主体、同一时间点或机制联系；目前独立信源 ${sources.length} 个。`,
      next:
        overrides.next ||
        '先打开两篇原文，找共同主体与时间线，再决定要不要写成一条可结算的判断。',
    },
    unknowns: sharedTags ? [`共享标签「${sharedTags}」是否指向同一现实变化，尚未核实。`] : [],
  };
}

export function createResearchCaseFromDraft(
  draft: ResearchCaseDraft,
  notes = ''
): ResearchCase {
  const now = new Date().toISOString();
  return {
    ...draft,
    id: newId(),
    createdAt: now,
    updatedAt: now,
    status: 'active',
    notes,
  };
}

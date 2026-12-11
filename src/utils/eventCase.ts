import type { NewsArticle } from '../types';
import type { EventBundle } from './decisionWorkflow';
import { articleSortTime } from './articleTime';
import { headlineSimilarity } from './evidenceProfile';

/**
 * 事实口径常量（口径 v1）。页面、方法页与导出快照都从这里取值，
 * 不允许别处另写一份数值。
 */
export const FACT_MIN_LENGTH = 6;
export const FACT_SAME_THRESHOLD = 0.5;

export interface CaseDay {
  date: string;
  label: string;
  articleCount: number;
  newFacts: string[];
  contradictions: number;
}

/**
 * 只认结构化事实：AI 一句话结论或七要素「发生了什么」。标题不算事实。
 */
function structuredFact(article: NewsArticle): string {
  const verdict = typeof article.oneSentenceVerdict === 'string' ? article.oneSentenceVerdict : '';
  const what = typeof article.sevenElements?.what === 'string' ? article.sevenElements.what : '';
  const text = (verdict || what).trim();
  return text.length >= FACT_MIN_LENGTH ? text : '';
}

function dayKey(timestamp: number): string {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function dayLabel(date: string): string {
  const [, month, day] = date.split('-');
  return `${month}-${day}`;
}

function clip(text: string, max = 120): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * 按天还原一个事件的变化：每天新增几篇、出现了哪些此前没有的事实、有没有相反证据。
 * 供"跟进案卷"使用；事实判重按标题相似度 0.5 阈值。
 */
export function buildEventCaseDays(bundle: EventBundle, maxDays = 5): CaseDay[] {
  const articles = [...bundle.articles].sort((left, right) => articleSortTime(left) - articleSortTime(right));
  const seenFacts: string[] = [];
  const days = new Map<string, CaseDay>();

  articles.forEach((article) => {
    const timestamp = articleSortTime(article);
    const key = dayKey(timestamp);
    const day = days.get(key) || {
      date: key,
      label: dayLabel(key),
      articleCount: 0,
      newFacts: [],
      contradictions: 0,
    };
    day.articleCount += 1;

    if (article.evidenceChain?.some((item) => item.relation === 'contradicts')) {
      day.contradictions += 1;
    }

    const fact = structuredFact(article);
    if (fact) {
      const isNew = seenFacts.every((seen) => headlineSimilarity(fact, seen) < FACT_SAME_THRESHOLD);
      if (isNew) {
        seenFacts.push(fact);
        day.newFacts.push(clip(fact));
      }
    }

    days.set(key, day);
  });

  return [...days.values()]
    .sort((left, right) => (left.date < right.date ? 1 : -1))
    .slice(0, maxDays);
}

export interface FactEntry {
  text: string;
  firstSeen: string;
  firstSeenLabel: string;
  lastSeen: string;
  sources: string[];
  articleCount: number;
  /** 是否最早出现在最新一天。 */
  fresh: boolean;
}

/**
 * 事实台账：把事件里的结构化事实摊平，同一事实只记一条，并累计它有几个来源、最早何时出现。
 * 与 buildEventCaseDays 用同一套事实口径与判重阈值（相似度 0.5）。
 */
export function buildFactLedger(bundle: EventBundle, maxFacts = 10): FactEntry[] {
  const articles = [...bundle.articles].sort((left, right) => articleSortTime(left) - articleSortTime(right));
  const rows: Array<{ raw: string; entry: FactEntry }> = [];
  let newestDay = '';

  articles.forEach((article) => {
    const fact = structuredFact(article);
    if (!fact) return;
    const key = dayKey(articleSortTime(article));
    if (key > newestDay) newestDay = key;

    const match = rows.find((row) => headlineSimilarity(fact, row.raw) >= FACT_SAME_THRESHOLD);
    if (match) {
      if (article.sourceName && !match.entry.sources.includes(article.sourceName)) {
        match.entry.sources.push(article.sourceName);
      }
      match.entry.articleCount += 1;
      if (key > match.entry.lastSeen) match.entry.lastSeen = key;
      return;
    }

    rows.push({
      raw: fact,
      entry: {
        text: clip(fact, 140),
        firstSeen: key,
        firstSeenLabel: dayLabel(key),
        lastSeen: key,
        sources: article.sourceName ? [article.sourceName] : [],
        articleCount: 1,
        fresh: false,
      },
    });
  });

  return rows
    .map((row) => ({ ...row.entry, fresh: row.entry.firstSeen === newestDay }))
    .sort((left, right) => {
      if (left.lastSeen !== right.lastSeen) return left.lastSeen < right.lastSeen ? 1 : -1;
      return left.firstSeen < right.firstSeen ? 1 : -1;
    })
    .slice(0, maxFacts);
}

export type CaseStage = 'reversal' | 'active' | 'stalled';

export interface EvidenceGrade {
  grade: 'strong' | 'medium' | 'weak';
  label: string;
  sourceCount: number;
  officialCount: number;
  contradictionCount: number;
  reasons: string[];
  upgrade: string;
}

/**
 * 证据强度：不猜"可信度百分比"，只按可核对的三件事分级 ——
 * 独立来源数、官方/一手文件数、相反证据数，并写明差什么才能升级。
 */
export function buildEvidenceGrade(bundle: EventBundle): EvidenceGrade {
  const sources = new Set(
    bundle.articles.map((article) => article.sourceName).filter((name): name is string => Boolean(name))
  );
  const official = bundle.evidence.filter(
    (item) =>
      item.relation !== 'contradicts' &&
      (item.sourceType === 'official_statement' || item.sourceType === 'primary_document')
  );
  const officialNames = new Set(official.map((item) => item.sourceName));
  const contradictionCount =
    bundle.evidence.filter((item) => item.relation === 'contradicts').length ||
    bundle.event.delta.contradictions.length;

  const grade: EvidenceGrade['grade'] =
    sources.size >= 3 && officialNames.size >= 1 && contradictionCount === 0
      ? 'strong'
      : sources.size >= 2 && contradictionCount <= 1
        ? 'medium'
        : 'weak';

  let upgrade: string;
  if (grade === 'strong') {
    upgrade = '已是本系统最高档：多源、有官方或一手文件、无相反证据。';
  } else if (officialNames.size === 0) {
    upgrade = '升级条件：拿到官方声明或一手文件。';
  } else if (sources.size < 2) {
    upgrade = '升级条件：找到第二个独立来源。';
  } else if (contradictionCount > 1) {
    upgrade = '升级条件：相反证据被解释清楚或被撤回。';
  } else {
    upgrade = '升级条件：再有一个独立来源交叉验证。';
  }

  return {
    grade,
    label: grade === 'strong' ? '强' : grade === 'medium' ? '中' : '弱',
    sourceCount: sources.size,
    officialCount: officialNames.size,
    contradictionCount,
    reasons: [
      `${sources.size} 个独立来源`,
      officialNames.size > 0 ? `${officialNames.size} 个官方/一手来源` : '无官方/一手文件',
      `${contradictionCount} 条相反证据`,
    ],
    upgrade,
  };
}

export interface CaseOverview {
  stage: CaseStage;
  stageLabel: string;
  note: string;
  dayCount: number;
  sourceCount: number;
  factsTotal: number;
  multiSourceFacts: number;
  singleSourceFacts: number;
  contradictions: number;
  reversalDate: string | null;
  newestDayLabel: string;
}

const STAGE_LABEL: Record<CaseStage, string> = {
  reversal: '出现反转',
  active: '仍在发酵',
  stalled: '暂无新事实',
};

/**
 * 案卷摘要：这件事现在到哪一步了 —— 用规则判定，不靠模型措辞。
 * 反转：此前的日子没有相反证据，某一天起出现；发酵：最新一天仍有新事实；停滞：最新一天只有报道。
 */
export function buildCaseOverview(bundle: EventBundle): CaseOverview {
  const days = buildEventCaseDays(bundle, 5).slice().sort((left, right) => (left.date < right.date ? -1 : 1));
  const ledger = buildFactLedger(bundle, Number.MAX_SAFE_INTEGER);
  const sources = new Set(
    bundle.articles.map((article) => article.sourceName).filter((name): name is string => Boolean(name))
  );

  const factsTotal = days.reduce((sum, day) => sum + day.newFacts.length, 0);
  const contradictions = days.reduce((sum, day) => sum + day.contradictions, 0);
  let reversalDate: string | null = null;
  days.forEach((day, index) => {
    if (!reversalDate && day.contradictions > 0 && index > 0) reversalDate = day.date;
  });

  const newest = days[days.length - 1];
  const stage: CaseStage = reversalDate
    ? 'reversal'
    : newest && newest.newFacts.length > 0
      ? 'active'
      : 'stalled';

  const newestDayLabel = newest ? newest.label : '—';
  let note: string;
  if (!newest) {
    note = '还没有跨天记录，先看下方报道。';
  } else if (reversalDate) {
    note = `相反证据首次出现在 ${dayLabel(reversalDate)}，此前只有单向说法。`;
  } else if (stage === 'active') {
    note = `最近一天（${newest.label}）又有 ${newest.newFacts.length} 条新事实。`;
  } else {
    note = `最近一天（${newest.label}）只有报道，没有新事实。`;
  }

  return {
    stage,
    stageLabel: STAGE_LABEL[stage],
    note,
    dayCount: days.length,
    sourceCount: sources.size,
    factsTotal,
    multiSourceFacts: ledger.filter((entry) => entry.sources.length >= 2).length,
    singleSourceFacts: ledger.filter((entry) => entry.sources.length < 2).length,
    contradictions,
    reversalDate,
    newestDayLabel,
  };
}

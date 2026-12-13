import type { NewsArticle } from '../types';
import type { EventBundle } from './decisionWorkflow';
import { articleSortTime } from './articleTime';
import { headlineSimilarity } from './evidenceProfile';
import { eventEvidenceGrade, type EvidenceAssessment } from './evidenceGrade';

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

/**
 * 案卷里的证据陈述。
 *
 * 这里**不再有第二套判据**：档位一律来自 `utils/evidenceGrade`（站内唯一引擎），
 * 本文件只补充案卷需要的可核对清单——几家独立来源、有没有官方/一手文件、几条相反证据，
 * 以及"差什么才能升级"这句话。
 *
 * 原先这里是 `strong/medium/weak` 三档，判据是"来源数 + 官方文件 + 矛盾数"，
 * 完全不看逐字核验。实测它与首页 A/B/C/D 在 6 组常见证据形态里 5 组互相打脸，
 * 最难看的一组：3 家独立源 + 官方文件但引文未逐字核对 → 首页说「B 多源未逐字核对」，
 * 案卷说「强 · 已是本系统最高档」。一手文件仍然重要，但它不是"引文核过没有"，
 * 所以降级为清单里的一行，不再参与定档。
 */
export interface EvidenceInventory {
  independentSources: number;
  /** 按来源名去重的原始计数：可能大于独立来源数（同集团只算一家） */
  rawSourceCount: number;
  officialCount: number;
  contradictionCount: number;
}

export interface CaseEvidence extends EvidenceAssessment {
  inventory: EvidenceInventory;
  reasons: string[];
  upgrade: string;
}

export function buildEvidenceInventory(bundle: EventBundle): EvidenceInventory {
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
    (Array.isArray(bundle.event.delta?.contradictions) ? bundle.event.delta.contradictions.length : 0);
  return {
    independentSources: Number(bundle.event.independentSourceCount) || 0,
    rawSourceCount: sources.size,
    officialCount: officialNames.size,
    contradictionCount,
  };
}

export function buildCaseEvidence(bundle: EventBundle): CaseEvidence {
  const assessment = eventEvidenceGrade(bundle);
  const inventory = buildEvidenceInventory(bundle);
  const reasons = [
    `${inventory.independentSources} 个独立来源`,
    inventory.officialCount > 0 ? `${inventory.officialCount} 个官方/一手文件` : '无官方/一手文件',
    `${inventory.contradictionCount} 条相反证据`,
    assessment.quoteVerified > 0 ? `${assessment.quoteVerified} 条引文逐字命中` : '引文未逐字核对',
  ];
  const upgrade = assessment.gap
    ? `${assessment.gap.action}：${assessment.gap.missing}`
    : '证据轴已到顶：引文逐字命中原文。';
  return { ...assessment, inventory, reasons, upgrade };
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

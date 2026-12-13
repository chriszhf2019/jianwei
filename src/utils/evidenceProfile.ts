import type { NewsArticle } from '../types';
import {
  EVIDENCE_TIER_LABEL,
  countVerbatimQuotes,
  evidenceGapOf,
  evidenceTierOf,
  tierCountSuffix,
  type EvidenceTier,
  type JudgmentGap,
} from '../shared/judgmentVocabulary';
import { articleSortTime } from './articleTime';
import { isQuoteVerified } from '../shared/verifiedQuoteIndex';
import { mediaProfile } from './mediaAuthority';
import { sourceGroupInfo, sourceGroupKey } from './sourceGrouping';

/**
 * 文章级证据档位 = 共享证据轴，不再有第二套状态词。
 *
 * 2026-12-12 收敛：这里原本有第四种状态 `official-single`（媒体档案 A/B 档 或 来源名含"见微"
 * 就能升档），把"来源名气"混进了"证据强度"。这正是偏食治理在拆的东西，现已移出判据：
 * 媒体档案仍然返回（`mediaTier`），但只作为信源侧信息展示，不参与定档。
 * 原 `unverified`（既无多源又无原文链接）也不是证据档位——它说的是"链都点不回去"，
 * 归 `hasOriginalLink` + 缺口动作表达。
 */
export type EvidenceStatus = EvidenceTier;

export interface EvidenceProfile {
  status: EvidenceStatus;
  /** 档位中文，来自共享词表，不由本文件拼写 */
  tierLabel: string;
  /** 逐字命中的引文条数（文章级：来自 evidenceChain，与事件级同一谓词） */
  quoteVerified: number;
  /** 差什么才能升级；无缺口为 null */
  gap: JudgmentGap | null;
  /** 按当前语料中 7 天内、标题相似度聚合后的不同发布方数量 */
  independentSources: number;
  sourceNames: string[];
  occurrenceCount: number;
  corroboratingArticleIds: string[];
  hasOriginalLink: boolean;
  hasPublishedTime: boolean;
  /** 媒体档案档位（A/B/C…）：信源侧信息，不参与证据定档 */
  mediaTier: string | null;
  /** AI 文本中列出的来源线索；仅用于提示，不参与独立来源计数。 */
  aiClaimedSources: number;
  title: string;
  note: string;
}

const COMMON_TITLE_WORDS = [
  '重磅',
  '最新',
  '突发',
  '快讯',
  '独家',
  '官方',
  '回应',
  '宣布',
  '消息',
  '报道',
];

const evidenceProfileCache = new WeakMap<
  object,
  WeakMap<object, Map<number, EvidenceProfile>>
>();

/** 归一化标题：只保留可用于事件匹配的字词，不把网址和标点当相似信号。 */
export function normalizeHeadline(input: string): string {
  let text = String(input || '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
  for (const word of COMMON_TITLE_WORDS) {
    text = text.split(word).join('');
  }
  return text;
}

function bigrams(text: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!text) return out;
  if (text.length === 1) {
    out.set(text, 1);
    return out;
  }
  for (let i = 0; i < text.length - 1; i += 1) {
    const gram = text.slice(i, i + 2);
    out.set(gram, (out.get(gram) || 0) + 1);
  }
  return out;
}

/** 从规范化标题对计算相似度；与 headlineSimilarity 同一口径。 */
function similarityFromNormalized(left: string, right: string, am: Map<string, number>, bm: Map<string, number>): number {
  if (!left || !right) return 0;
  if (left === right) return 1;
  const shorter = left.length <= right.length ? left : right;
  const longer = left.length > right.length ? left : right;
  if (shorter.length >= 8 && longer.includes(shorter)) return 0.88;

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
  return union > 0 ? intersection / union : 0;
}

/** 标题事件相似度：字符二元组重合度；包含关系需至少 8 个有效字符。 */
export function headlineSimilarity(a: string, b: string): number {
  const left = normalizeHeadline(a);
  const right = normalizeHeadline(b);
  return similarityFromNormalized(left, right, bigrams(left), bigrams(right));
}

function publisherKey(article: Pick<NewsArticle, 'sourceName' | 'sourceUrl'>): string {
  return sourceGroupKey(article.sourceName, article.sourceUrl);
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 文章级预计算条目：规范化标题、bigram、时间、发布方键。
 * 全部与语料无关，因此可跨调用方（态势解读 / EvidenceBadge / 首页筛选）共享。
 */
interface ArticleScanEntry {
  normalized: string;
  grams: Map<string, number>;
  sortTime: number;
  pKey: string;
}

const articleScanCache = new WeakMap<NewsArticle, ArticleScanEntry>();

function scanEntry(article: NewsArticle): ArticleScanEntry {
  let entry = articleScanCache.get(article);
  if (!entry) {
    const normalized = normalizeHeadline(article.title);
    entry = {
      normalized,
      grams: bigrams(normalized),
      sortTime: articleSortTime(article),
      pKey: publisherKey(article),
    };
    articleScanCache.set(article, entry);
  }
  return entry;
}

/**
 * 真实可追溯性档案。
 *
 * 这里不输出“真假分数”：标题相似只能证明报道可能指向同一事件，不能证明内容为真。
 * AI 生成的 multiSources 也不计入 sources，避免把模型记忆误当成独立新闻来源。
 */
export function buildEvidenceProfile(
  article: NewsArticle,
  corpus: readonly NewsArticle[] = [],
  similarityThreshold = 0.46
): EvidenceProfile {
  let corpusCache = evidenceProfileCache.get(article);
  if (!corpusCache) {
    corpusCache = new WeakMap<object, Map<number, EvidenceProfile>>();
    evidenceProfileCache.set(article, corpusCache);
  }
  let thresholdCache = corpusCache.get(corpus);
  if (!thresholdCache) {
    thresholdCache = new Map<number, EvidenceProfile>();
    corpusCache.set(corpus, thresholdCache);
  }
  const cached = thresholdCache.get(similarityThreshold);
  if (cached) return cached;

  const self = scanEntry(article);
  const directMatches = corpus.filter((candidate) => {
    if (candidate.id === article.id) return false;
    const cand = scanEntry(candidate);
    if (cand.pKey === self.pKey) return false;
    if (!self.sortTime || !cand.sortTime) return false;
    if (Math.abs(self.sortTime - cand.sortTime) > SEVEN_DAYS_MS) return false;
    return similarityFromNormalized(self.normalized, cand.normalized, self.grams, cand.grams) >= similarityThreshold;
  });

  const candidates = [article, ...directMatches];
  const sourceKeys = new Set(
    candidates.flatMap((item) => [
      publisherKey(item),
      ...(item.sourceOccurrences || []).map((occurrence) => publisherKey(occurrence)),
    ]).filter(Boolean)
  );
  const sourceNames = [...new Set(
    candidates.flatMap((item) => [
      item.sourceName,
      ...(item.sourceOccurrences || []).map((occurrence) => occurrence.sourceName),
    ]).filter(Boolean)
  )];
  const occurrenceCount = candidates.reduce(
    (count, item) => count + 1 + (item.sourceOccurrences?.length || 0),
    0
  );
  const hasOriginalLink = Boolean(article.sourceUrl);
  const hasPublishedTime = articleSortTime(article) > 0;
  const aiClaimedSources = Array.isArray(article.rippleEffect?.multiSources)
    ? article.rippleEffect.multiSources.length
    : 0;
  const storedSourceCount = Number(article.sourceCount) || 0;
  const independentSources = Math.max(1, sourceKeys.size, storedSourceCount);
  // 逐字核验有两个来源，都用同一谓词判定：
  // 1) 文章自带的证据链（AI 生成后经 /api/source/inspect 核验）；
  // 2) 证据环的自动核验结论——按「原文链接 + 本条会用的引文」查内容级索引，
  //    这条链在 2026-12-12 之前是断的：核验只写 evidence 表，界面却按语料现算。
  const quoteVerified =
    countVerbatimQuotes(article.evidenceChain) +
    (isQuoteVerified(article.sourceUrl, article.summary || article.title) ? 1 : 0);
  const status = evidenceTierOf({ quoteVerified: quoteVerified > 0, independentSources });
  const tierLabel = EVIDENCE_TIER_LABEL[status];
  // 缺口只按证据轴说：这一层徽标讲的是"能不能追溯回去"，生成方式由字段自己的
  // PROVENANCE_NOTE 负责，两处不抢同一句话。
  const gap = evidenceGapOf(status);
  const profile = mediaProfile(article.sourceName, article.sourceUrl);
  const groupInfos = candidates.map((item) => sourceGroupInfo(item.sourceName, item.sourceUrl));

  const title = `${tierLabel}${tierCountSuffix(status, independentSources)}`;

  const note = [
    gap ? gap.missing : '引文已逐字对上原文。',
    `独立来源按当前语料中 7 天内、标题事件相似度 ≥ ${Math.round(similarityThreshold * 100)}% 的不同来源集团聚合。`,
    groupInfos.some((group) => !group.known)
      ? '部分来源的母集团未登记，系统只按域名区分，不擅自判为独立或同源。'
      : '',
    hasOriginalLink ? '已附原文链接。' : '缺少原文链接。',
    hasPublishedTime ? '发布时间可解析。' : '缺少可解析发布时间。',
    aiClaimedSources > 0
      ? `另有 ${aiClaimedSources} 条 AI 列出的来源线索；它们不参与独立来源计数，也未经过联网核验。`
      : '',
    profile ? `媒体档案 ${profile.tier} 档，只作信源说明，不参与证据定档。` : '',
    '该档案描述可追溯性，不判断报道内容真假。',
  ]
    .filter(Boolean)
    .join(' ');

  const result = {
    status,
    tierLabel,
    quoteVerified,
    gap,
    independentSources,
    sourceNames,
    occurrenceCount,
    corroboratingArticleIds: directMatches.map((item) => item.id),
    hasOriginalLink,
    hasPublishedTime,
    mediaTier: profile?.tier ?? null,
    aiClaimedSources,
    title,
    note,
  };
  thresholdCache.set(similarityThreshold, result);
  return result;
}

import type {
  ClaimVerdict,
  JudgmentBaseline,
  JudgmentReview,
  JudgmentStatus,
  PersonalJudgment,
} from '../types';

/**
 * 个人判断档案（3.0 P6）。
 *
 * 纪律：
 * 1. 判断写下时固定一个基线快照（当时看到哪些文章、哪些主张、哪些来源分组）。
 * 2. 复评只追加记录，不改写判断正文、不改写基线、不删除旧复评。
 * 3. 复评的差异全部由真实事件数据算出，不做 AI 推测；没有变化就如实写没有变化。
 */

/** 公开事件详情的读取形状（与 /api/events/:id 返回一致的最小字段）。 */
export interface EventDetailLike {
  event: {
    id: string;
    title: string;
    articleCount: number;
    independentSourceCount: number;
  };
  articles: Array<{ id: string }>;
  claims: Array<{ text: string; verdict: string }>;
  independence: Array<{ group: string; evidenceCount?: number }>;
}

function fnv1a(seed: string): string {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function normalizedClaim(value: string): string {
  return String(value || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '').slice(0, 160);
}

function verdictOf(value: string): ClaimVerdict {
  const allowed: ClaimVerdict[] = ['supported', 'contested', 'unsupported', 'inference', 'unknown'];
  return (allowed as string[]).includes(value) ? (value as ClaimVerdict) : 'unknown';
}

export function buildJudgmentBaseline(detail: EventDetailLike, nowIso = new Date().toISOString()): JudgmentBaseline {
  return {
    capturedAt: nowIso,
    articleCount: Number(detail.event.articleCount || detail.articles.length || 0),
    articleIds: detail.articles.map((article) => String(article.id)),
    claims: detail.claims.map((claim) => ({ text: String(claim.text || ''), verdict: verdictOf(claim.verdict) })),
    independenceGroups: detail.independence.map((group) => String(group.group)),
  };
}

export interface CreateJudgmentInput {
  ownerUserId: string;
  eventId: string;
  eventTitle: string;
  question: string;
  judgment: string;
  basis: string;
  confidence: number;
  horizonDays: number;
  detail: EventDetailLike;
}

export function createPersonalJudgment(
  input: CreateJudgmentInput,
  nowIso = new Date().toISOString(),
): PersonalJudgment {
  const id = `jgm_${fnv1a(`${input.ownerUserId}|${input.eventId}|${input.question}|${input.judgment}|${nowIso}`)}`;
  return {
    id,
    ownerUserId: input.ownerUserId,
    eventId: input.eventId,
    eventTitle: input.eventTitle,
    question: String(input.question || '').trim(),
    judgment: String(input.judgment || '').trim(),
    basis: String(input.basis || '').trim(),
    confidence: Math.max(0, Math.min(100, Math.round(Number(input.confidence) || 0))),
    horizonDays: Math.max(1, Math.min(3650, Math.round(Number(input.horizonDays) || 30))),
    status: 'open',
    baseline: buildJudgmentBaseline(input.detail, nowIso),
    reviews: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export interface JudgmentDiff {
  articleCount: number;
  newArticleIds: string[];
  verdictChanges: Array<{ text: string; from: ClaimVerdict; to: ClaimVerdict }>;
  newIndependenceGroups: string[];
  summary: string;
}

/** 当前事件相对判断基线的真实差异；只比较落库数据，不生成新事实。 */
export function diffAgainstBaseline(judgment: PersonalJudgment, detail: EventDetailLike): JudgmentDiff {
  const baseline = judgment.baseline || {
    capturedAt: judgment.createdAt,
    articleCount: 0,
    articleIds: [],
    claims: [],
    independenceGroups: [],
  };
  return diffAgainstSnapshot(baseline, detail);
}

/** 复评的比较基准：最近一次复评看到的快照；还没有复评时用判断基线。 */
function reviewDiffBase(judgment: PersonalJudgment) {
  const latest = judgment.reviews[judgment.reviews.length - 1];
  if (latest && Array.isArray(latest.snapshotArticleIds)) {
    return {
      articleIds: latest.snapshotArticleIds,
      claims: latest.snapshotClaims,
      independenceGroups: latest.snapshotGroups,
    };
  }
  return {
    articleIds: judgment.baseline.articleIds,
    claims: judgment.baseline.claims,
    independenceGroups: judgment.baseline.independenceGroups,
  };
}

function diffAgainstSnapshot(
  base: { articleIds: string[]; claims: Array<{ text: string; verdict: ClaimVerdict }>; independenceGroups: string[] },
  detail: EventDetailLike,
): JudgmentDiff {
  const knownArticles = new Set(base.articleIds.map(String));
  const newArticleIds = detail.articles.map((article) => String(article.id)).filter((id) => !knownArticles.has(id));

  const previous = new Map(
    base.claims.map((claim) => [normalizedClaim(claim.text), claim.verdict] as const),
  );
  const verdictChanges: Array<{ text: string; from: ClaimVerdict; to: ClaimVerdict }> = [];
  for (const claim of detail.claims) {
    const key = normalizedClaim(claim.text);
    const before = previous.get(key);
    const after = verdictOf(claim.verdict);
    if (before && before !== after) verdictChanges.push({ text: String(claim.text || ''), from: before, to: after });
  }

  const knownGroups = new Set(base.independenceGroups.map(String));
  const newIndependenceGroups = detail.independence
    .map((group) => String(group.group))
    .filter((group) => !knownGroups.has(group));

  const parts: string[] = [];
  parts.push(newArticleIds.length > 0 ? `新增文章 ${newArticleIds.length} 篇` : '没有新增文章');
  parts.push(verdictChanges.length > 0 ? `主张状态变化 ${verdictChanges.length} 条` : '主张状态无变化');
  parts.push(newIndependenceGroups.length > 0 ? `新增独立来源分组 ${newIndependenceGroups.length} 个` : '独立来源分组无新增');

  return {
    articleCount: Number(detail.event.articleCount || detail.articles.length || 0),
    newArticleIds,
    verdictChanges,
    newIndependenceGroups,
    summary: parts.join('；') + '。',
  };
}

export interface ReviewOptions {
  trigger?: 'manual' | 'outcome';
  note?: string;
  statusAfter?: JudgmentStatus;
}

/** 追加一次复评：返回新的判断对象，旧判断正文、基线与已有复评原样保留。 */
export function appendJudgmentReview(
  judgment: PersonalJudgment,
  detail: EventDetailLike,
  options: ReviewOptions = {},
  nowIso = new Date().toISOString(),
): PersonalJudgment {
  // 复评以「上次复评看到的快照」为基准；没有复评过才回退到判断基线。
  const diff = diffAgainstSnapshot(reviewDiffBase(judgment), detail);
  const review: JudgmentReview = {
    id: `rvw_${fnv1a(`${judgment.id}|${nowIso}|${judgment.reviews.length}`)}`,
    reviewedAt: nowIso,
    trigger: options.trigger || 'manual',
    articleCount: diff.articleCount,
    newArticleIds: diff.newArticleIds,
    verdictChanges: diff.verdictChanges,
    newIndependenceGroups: diff.newIndependenceGroups,
    summary: diff.summary,
    note: String(options.note || '').trim(),
    statusAfter: options.statusAfter,
    snapshotArticleIds: detail.articles.map((article) => String(article.id)),
    snapshotGroups: detail.independence.map((group) => String(group.group)),
    snapshotClaims: detail.claims.map((claim) => ({ text: String(claim.text || ''), verdict: verdictOf(claim.verdict) })),
  };
  return {
    ...judgment,
    status: options.statusAfter || judgment.status,
    reviews: [...judgment.reviews, review],
    updatedAt: nowIso,
  };
}

/** 判断是否已到观察期限（用于界面提示，不做自动裁决）。 */
export function judgmentHorizonPassed(judgment: PersonalJudgment, nowMs = Date.now()): boolean {
  return nowMs - Date.parse(judgment.createdAt) > judgment.horizonDays * 24 * 60 * 60 * 1000;
}

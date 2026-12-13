import type { DecisionPacket, DecisionReviewOutcome, PredictionContract } from '../types';
import { countVerbatimQuotes } from '../shared/judgmentVocabulary';
import type { EventBundle } from './decisionWorkflow';
import { articleSortTime } from './articleTime';

/**
 * 事件三引擎（3.0.10）：事件演化 / 证据推理 / 认知成长。
 *
 * 设计原则与产品其余部分一致：
 * 1. 全部由真实字段按规则推导，不调用模型、不编造数字；已有 AI 加工结果（七要素、深度解读）
 *    只在字段存在时引用，缺失就如实说明未生成；
 * 2. 三个引擎共用同一份事件、主张、证据、用户判断数据，和看变化、事件库、决策包口径一致；
 * 3. 每条规则都能在界面上一句话解释清楚，方便用户复核。
 */

function clipText(value: unknown, max = 90): string {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max).replace(/[，。；、\s]+$/u, '')}…`;
}

function dateLabel(iso: string | undefined): string {
  const time = Date.parse(String(iso || ''));
  if (!Number.isFinite(time)) return '时间未标注';
  const date = new Date(time);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

// ---------------------------------------------------------------------------
// 引擎一：事件演化
// ---------------------------------------------------------------------------

export interface EvolutionPhase {
  key: 'first' | 'spread' | 'turning' | 'latest';
  label: string;
  date: string;
  detail: string;
  articleId?: string;
  title?: string;
  sourceName?: string;
}

export interface EvolutionSummary {
  phases: EvolutionPhase[];
  statusText: string;
  /** 下一步观察点：来自未决主张与缺失证据，最多 3 条 */
  watchNext: string[];
  articleCount: number;
  independentSources: number;
  spanDays: number;
}

const EVENT_STATE_TEXT: Record<string, string> = {
  new: '新出现的事件：只有一轮报道，还没有后续进展',
  changed: '仍在发酵：近期有新报道或新事实进入',
  stable: '近期没有新进展：成员文章都在更早的窗口内',
};

export function buildEvolutionPhases(bundle: EventBundle): EvolutionSummary {
  const articles = [...bundle.articles].sort((left, right) => articleSortTime(left) - articleSortTime(right));
  const phases: EvolutionPhase[] = [];
  const first = articles[0];
  const latest = articles[articles.length - 1];
  if (first) {
    phases.push({
      key: 'first',
      label: '首次出现',
      date: first.publishedAt || '',
      detail: `${first.sourceName || '未知来源'} 报道「${clipText(first.title, 70)}」`,
      articleId: first.id,
      title: first.title,
      sourceName: first.sourceName,
    });
  }
  if (articles.length > 1) {
    const sources = Math.max(1, bundle.event.independentSourceCount);
    phases.push({
      key: 'spread',
      label: '报道扩散',
      date: latest?.publishedAt || bundle.event.lastChangedAt,
      detail: `累计 ${articles.length} 篇报道、${sources} 个独立来源；最近一篇来自 ${latest?.sourceName || '未知来源'}`,
      articleId: latest?.id,
      title: latest?.title,
      sourceName: latest?.sourceName,
    });
  }
  // 转折：最早一条相反证据；没有就明确说没有，不拿模型推测充当。
  const contradiction = bundle.evidence
    .filter((item) => item.relation === 'contradicts')
    .sort((left, right) => Date.parse(String(left.publishedAt || '')) - Date.parse(String(right.publishedAt || '')))[0];
  if (contradiction) {
    phases.push({
      key: 'turning',
      label: '出现相反证据',
      date: contradiction.publishedAt || '',
      detail: `${contradiction.sourceName || '未知来源'}：${clipText(contradiction.quote || contradiction.note, 70)}`,
    });
  }
  if (latest && latest !== first) {
    const afterTurning = contradiction?.publishedAt
      ? Date.parse(String(contradiction.publishedAt)) <= articleSortTime(latest)
      : false;
    phases.push({
      key: 'latest',
      label: afterTurning ? '转折之后的最新进展' : '最近更新',
      date: latest.publishedAt || '',
      detail: `${latest.sourceName || '未知来源'} 报道「${clipText(latest.title, 70)}」`,
      articleId: latest.id,
      title: latest.title,
      sourceName: latest.sourceName,
    });
  }

  const spanMs = first && latest ? Math.max(0, articleSortTime(latest) - articleSortTime(first)) : 0;
  const watchNext: string[] = [];
  for (const claim of bundle.claims) {
    // 「模型推断」同样属于未确认：没有逐字可核验证据之前，不能当作已有结论。
    const pending =
      claim.verdict === 'unknown'
      || claim.verdict === 'unsupported'
      || claim.verdict === 'contested'
      || claim.verdict === 'inference';
    if (pending) {
      watchNext.push(`尚未确认：${clipText(claim.text, 60)}`);
      if (watchNext.length >= 2) break;
    }
  }
  for (const gap of bundle.event.delta.missingEvidence) {
    if (watchNext.length >= 3) break;
    watchNext.push(`缺证据：${clipText(gap, 60)}`);
  }
  if (watchNext.length === 0) {
    watchNext.push(
      bundle.claims.length === 0
        ? '这个事件还没有拆出可观察的主张'
        : '现有主张都有逐条证据对应，继续观察是否出现相反证据'
    );
  }

  return {
    phases,
    statusText: EVENT_STATE_TEXT[bundle.event.state] || '事件状态未标注',
    watchNext: watchNext.slice(0, 3),
    articleCount: articles.length,
    independentSources: Math.max(1, bundle.event.independentSourceCount),
    spanDays: spanMs > 0 ? Math.max(1, Math.round(spanMs / 86_400_000)) : 0,
  };
}

// ---------------------------------------------------------------------------
// 引擎二：证据推理
// ---------------------------------------------------------------------------

export type ReasoningKind = 'fact' | 'inference' | 'hypothesis';

export interface ReasoningClaim {
  claimId: string;
  text: string;
  verdict: string;
  verdictLabel: string;
  kind: ReasoningKind;
  kindLabel: string;
  supports: number;
  contradicts: number;
  missing: number;
  /** 背景/上下文证据：说明存在但不算支持或反对 */
  context: number;
  verified: number;
  sentence: string;
  needToChange: string;
}

const CLAIM_VERDICT_LABEL: Record<string, string> = {
  supported: '证据支持',
  contested: '存在冲突',
  unsupported: '证据不足',
  inference: '模型推断',
  unknown: '待核验',
};

const KIND_LABEL: Record<ReasoningKind, string> = {
  fact: '事实层',
  inference: '推断层',
  hypothesis: '假设层',
};

/**
 * 把「事实 / 推断 / 假设」分层绑定到 claim 与 evidence：
 * - 事实层：至少一条逐字可核验（quote_verified / verified）证据；
 * - 推断层：模型生成或明确标为 inference 的主张；
 * - 假设层：没有任何可核验证据，全部缺失。
 */
export function reasoningKind(claim: { verdict: string; generatedBy?: string }, verified: number, evidenceCount: number): ReasoningKind {
  if (verified > 0) return 'fact';
  if (claim.generatedBy === 'model' || claim.verdict === 'inference') return 'inference';
  if (evidenceCount === 0) return 'hypothesis';
  return claim.verdict === 'contested' ? 'inference' : 'hypothesis';
}

export function buildEvidenceReasoning(bundle: EventBundle): ReasoningClaim[] {
  return bundle.claims.map((claim) => {
    const related = bundle.evidence.filter((item) => item.claimId === claim.id || claim.evidenceIds.includes(item.id));
    const supports = related.filter((item) => item.relation === 'supports').length;
    const contradicts = related.filter((item) => item.relation === 'contradicts').length;
    const missing = related.filter((item) => item.relation === 'missing').length;
    const context = related.filter((item) => item.relation === 'context').length;
    // 「逐字可核验」只认 quote_verified；paraphrase（转述）不算。
    // 逐字核验只有一处判据（shared/judgmentVocabulary）
    const verified = countVerbatimQuotes(related);
    const kind = reasoningKind(claim, verified, related.length);
    const sentence =
      related.length === 0
        ? '还没有绑定任何证据'
        : `${supports} 条支持（其中 ${verified} 条逐字可核验）· ${contradicts} 条相反 · ${missing} 条缺失${
            context > 0 ? ` · ${context} 条背景` : ''
          } → ${CLAIM_VERDICT_LABEL[claim.verdict] || '待核验'}`;
    const needToChange =
      claim.verdict === 'contested'
        ? '要下结论：需要澄清相互矛盾的两种说法，至少一方给出可核验的原始文件'
        : claim.verdict === 'supported'
          ? '要推翻它：需要一条来自独立来源、可逐字核验的相反证据'
          : '要确认它：需要一条来自独立来源、可逐字核验的支持证据';
    return {
      claimId: claim.id,
      text: claim.text,
      verdict: claim.verdict,
      verdictLabel: CLAIM_VERDICT_LABEL[claim.verdict] || '待核验',
      kind,
      kindLabel: KIND_LABEL[kind],
      supports,
      contradicts,
      missing,
      context,
      verified,
      sentence,
      needToChange,
    };
  });
}

// ---------------------------------------------------------------------------
// 引擎三：认知成长
// ---------------------------------------------------------------------------

const DECISION_KIND_LABEL: Record<string, string> = {
  observe: '观察',
  act: '行动',
  avoid: '回避',
  forecast: '预测',
};

const DECISION_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  committed: '已立约',
  tracking: '跟踪中',
  due: '待复盘',
  reviewed: '已复盘',
  archived: '已归档',
};

const REVIEW_OUTCOME_LABEL: Record<DecisionReviewOutcome, string> = {
  hold: '维持原判断',
  adjust: '调整判断',
  close: '结案',
};

export interface GrowthEntry {
  id: string;
  /** decision = 决策包；forecast = 预测契约 */
  source: 'decision' | 'forecast';
  at: string;
  kindLabel: string;
  statusLabel: string;
  thesis: string;
  confidence: number;
  reviewLabel?: string;
  /** 预测契约的结算结果摘要（命中/落空/待结算 + Brier） */
  outcomeNote?: string;
}

export interface ForecastRecord {
  total: number;
  hit: number;
  miss: number;
  pending: number;
  /** 已结算契约的平均 Brier 分（0 最好、2 最差）；没有已结算时为 null */
  avgBrier: number | null;
}

export interface CognitiveGrowth {
  entries: GrowthEntry[];
  stateText: string;
  /** 最近一次立约之后新增的证据与相反证据（规则比对，不推测立场） */
  evidenceSinceCommit: { newEvidence: number; newContradictions: number } | null;
  /** 需要用户重新审视的原因；null 表示没有新情况 */
  revisitReason: string | null;
  /** 本事件的预测契约战绩；没有契约时为 null */
  forecasts: ForecastRecord | null;
}

const FORECAST_STATUS: Record<PredictionContract['status'], { label: string; verdict: 'hit' | 'miss' | 'pending' }> = {
  pending: { label: '待结算', verdict: 'pending' },
  verified_hit_user: { label: '用户命中', verdict: 'hit' },
  verified_hit_ai: { label: 'AI 命中', verdict: 'miss' },
  verified_both_win: { label: '双方命中', verdict: 'hit' },
  verified_both_miss: { label: '双方落空', verdict: 'miss' },
};

function forecastEntries(
  bundle: EventBundle,
  contracts: PredictionContract[]
): { entries: GrowthEntry[]; records: PredictionContract[] } {
  const records = contracts.filter((contract) => {
    if (contract.eventId) return contract.eventId === bundle.event.id;
    // 旧契约没有 eventId：按成员文章反查
    return bundle.articles.some((article) => article.id === contract.articleId);
  });
  const entries = records.map((contract) => {
      const status = FORECAST_STATUS[contract.status] || { label: String(contract.status), verdict: 'pending' as const };
      const parts = [status.label];
      if (contract.status !== 'pending') {
        if (typeof contract.brierScore === 'number') parts.push(`Brier ${contract.brierScore.toFixed(2)}`);
        if (contract.actualOutcome) parts.push(clipText(contract.actualOutcome, 24));
      } else if (contract.targetVerificationDate) {
        parts.push(`到期 ${dateLabel(contract.targetVerificationDate)}`);
      }
      return {
        id: contract.id,
        source: 'forecast' as const,
        at: contract.createdAt,
        kindLabel: '预测契约',
        statusLabel: status.label,
        thesis: contract.question,
        confidence: contract.userPred?.confidence ?? 0,
        outcomeNote: parts.join(' · '),
      };
  });
  return { entries, records };
}

export function buildCognitiveGrowth(
  bundle: EventBundle,
  packets: DecisionPacket[],
  contracts: PredictionContract[] = []
): CognitiveGrowth {
  const decisionEntries: GrowthEntry[] = packets
    .filter((packet) => packet.primaryEventId === bundle.event.id)
    .map((packet) => {
      const lastReview = packet.reviews && packet.reviews.length > 0
        ? packet.reviews[packet.reviews.length - 1]
        : null;
      return {
        id: packet.id,
        source: 'decision' as const,
        at: packet.updatedAt || packet.createdAt,
        kindLabel: DECISION_KIND_LABEL[packet.decisionType] || packet.decisionType,
        statusLabel: DECISION_STATUS_LABEL[packet.status] || packet.status,
        thesis: packet.thesis,
        confidence: packet.confidence,
        reviewLabel: lastReview ? REVIEW_OUTCOME_LABEL[lastReview.outcome] || lastReview.outcome : undefined,
      };
    });
  const { entries: forecasts, records } = forecastEntries(bundle, contracts);
  const entries = [...decisionEntries, ...forecasts].sort(
    (left, right) => Date.parse(right.at) - Date.parse(left.at)
  );

  const verdicts = records.map((contract) => FORECAST_STATUS[contract.status]?.verdict || 'pending');
  const briers = records
    .map((contract) => contract.brierScore)
    .filter((score): score is number => typeof score === 'number' && Number.isFinite(score));
  const forecastRecord: ForecastRecord | null = forecasts.length === 0
    ? null
    : {
        total: forecasts.length,
        hit: verdicts.filter((verdict) => verdict === 'hit').length,
        miss: verdicts.filter((verdict) => verdict === 'miss').length,
        pending: verdicts.filter((verdict) => verdict === 'pending').length,
        avgBrier: briers.length > 0 ? briers.reduce((sum, score) => sum + score, 0) / briers.length : null,
      };

  if (entries.length === 0) {
    return {
      entries,
      stateText: '还没有对本事件形成判断。先形成一次预测或决策草稿，之后每次复盘都会记在这里。',
      evidenceSinceCommit: null,
      revisitReason: null,
      forecasts: null,
    };
  }

  const latestEntry = entries[0];
  const committedAt = Date.parse(String(latestEntry.at));
  let evidenceSinceCommit: CognitiveGrowth['evidenceSinceCommit'] = null;
  if (Number.isFinite(committedAt)) {
    const newer = bundle.evidence.filter((item) => {
      const time = Date.parse(String(item.publishedAt || ''));
      return Number.isFinite(time) && time > committedAt;
    });
    evidenceSinceCommit = {
      newEvidence: newer.length,
      newContradictions: newer.filter((item) => item.relation === 'contradicts').length,
    };
  }
  const revisitReason =
    evidenceSinceCommit && evidenceSinceCommit.newContradictions > 0
      ? `最近一次判断之后新增 ${evidenceSinceCommit.newContradictions} 条相反证据，原假设可能需要调整`
      : null;

  const stateText = `${entries.length} 次判断 · 最近一次 ${dateLabel(latestEntry.at)}（${latestEntry.kindLabel}，信心 ${latestEntry.confidence}%）· ${latestEntry.statusLabel}`;
  return { entries, stateText, evidenceSinceCommit, revisitReason, forecasts: forecastRecord };
}

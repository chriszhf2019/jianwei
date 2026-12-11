/**
 * 处理状态（3.0.2）：一条新闻从「已采集」走到「已形成事件档案」的七级状态。
 *
 * 设计约束：
 * - 状态只能由真实数据推导，不允许前端"假装完成"。每一级的判定依据写在 `basis` 里，
 *   界面上直接展示给用户，看到「已交叉核验」就知道依据是什么。
 * - 同一套判定在服务端（SQL 统计 / 队列）和前端（详情页状态条）共用，避免两边口径漂移。
 * - 第七级「已形成事件档案」要求档案里确实有主张与时间线，不是"挂了个事件 id"就算。
 */

export type ProcessingStageKey =
  | 'collected'
  | 'body'
  | 'facts'
  | 'sources'
  | 'verified'
  | 'analyzed'
  | 'archived';

export interface ProcessingStageDef {
  key: ProcessingStageKey;
  label: string;
  /** 达成这一级意味着什么（给用户看的判定标准）。 */
  hint: string;
  /** 卡在这一级时，系统下一步会做什么。 */
  nextAction: string;
}

export const PROCESSING_STAGES: ProcessingStageDef[] = [
  {
    key: 'collected',
    label: '已采集',
    hint: '文章已入库，保留原始标题、来源与原文链接。',
    nextAction: '抓取原文页面，拿到正文。',
  },
  {
    key: 'body',
    label: '已提取正文',
    hint: '已抓到原文正文（不少于 400 字），解读不再只依赖 RSS 摘要。',
    nextAction: '从正文抽取七要素事实。',
  },
  {
    key: 'facts',
    label: '已提取事实',
    hint: '已从正文抽出七要素：谁、何时、何地、做了什么、为什么、影响谁、所以呢。',
    nextAction: '与同一事件的其他报道做关联。',
  },
  {
    key: 'sources',
    label: '已关联来源',
    hint: '已归入事件档案，且事件里有至少 2 篇报道（转载按同一来源计，不重复计）。',
    nextAction: '比对独立来源的说法，做交叉核验。',
  },
  {
    key: 'verified',
    label: '已交叉核验',
    hint: '至少 2 条独立来源印证，且至少 1 条证据引文在原文中定位成功。',
    nextAction: '基于正文生成 AI 解读，并标明为模型推断。',
  },
  {
    key: 'analyzed',
    label: '已完成 AI 分析',
    hint: '已基于正文生成解读（七要素 / 大白话 / 综合解读），结论标注为模型推断。',
    nextAction: '补齐事件档案的时间线与主张证据。',
  },
  {
    key: 'archived',
    label: '已形成事件档案',
    hint: '事件档案含主张、证据与时间线，可在看变化、首页事件档案中打开。',
    nextAction: '持续跟踪后续报道与更新。',
  },
];

export const PROCESSING_STAGE_KEYS = PROCESSING_STAGES.map((stage) => stage.key);

/** 单篇文章的原始事实输入（服务端从 DB 聚合，前端从文章字段推导）。 */
export interface ArticleProcessingFacts {
  contentLength: number;
  contentBasis?: string;
  hasSevenElements: boolean;
  /** 已归入的事件 id（没有则为空）。 */
  eventId?: string | null;
  /** 所属事件的报道篇数与独立来源数。 */
  eventArticleCount: number;
  eventIndependentSourceCount: number;
  /** 引文在原文中定位成功的证据条数。 */
  verifiedEvidenceCount: number;
  hasAiAnalysis: boolean;
  /** 事件档案是否已有主张与时间线。 */
  eventHasClaims: boolean;
  eventHasTimeline: boolean;
  /**
   * 文章是否早于事件归档窗口（默认近 14 天）。
   * 窗口外的文章按设计不参与事件聚类，卡在「已关联来源」是预期行为，不是故障。
   */
  outsideEventWindow?: boolean;
}

export interface ArticleProcessingState {
  /** 连续达成的最高一级。 */
  stage: ProcessingStageKey;
  stageIndex: number;
  stages: Array<{
    key: ProcessingStageKey;
    label: string;
    done: boolean;
    /** 达成依据（数据里的具体数字），未达成则为空。 */
    basis: string;
  }>;
  /** 卡在第几级、为什么。 */
  blockedAt: ProcessingStageKey | null;
  blockedReason: string;
  /** 人话的下一步。 */
  nextAction: string;
  /** 是否可以一键重试正文抓取（仅卡在已采集、且有原文链接时）。 */
  retryable: boolean;
}

export function stageLabel(key: ProcessingStageKey): string {
  return PROCESSING_STAGES.find((stage) => stage.key === key)?.label || key;
}

const BODY_MIN_CHARS = 400;

/**
 * 由真实字段推导处理状态。
 * 注意：七级不是严格串行——例如「已关联来源」依赖事件归档，可能先于「已提取正文」达成。
 * 这里对每一级单独判定，再取"从已采集开始连续达成"的最高一级作为当前阶段，
 * 这样不会出现"跳过某级却宣称到顶"。
 */
export function deriveArticleProcessingState(facts: ArticleProcessingFacts): ArticleProcessingState {
  const body = facts.contentLength >= BODY_MIN_CHARS || facts.contentBasis === 'full_article';
  const linked = Boolean(facts.eventId) && facts.eventArticleCount >= 1;
  const sources = Boolean(facts.eventId) && facts.eventArticleCount >= 2;
  const verified =
    Boolean(facts.eventId) &&
    facts.eventIndependentSourceCount >= 2 &&
    facts.verifiedEvidenceCount >= 1;
  const archived =
    Boolean(facts.eventId) && facts.eventHasClaims && facts.eventHasTimeline;

  const done: Record<ProcessingStageKey, boolean> = {
    collected: true,
    body,
    facts: facts.hasSevenElements,
    sources,
    verified,
    analyzed: facts.hasAiAnalysis,
    archived,
  };

  const basis: Record<ProcessingStageKey, string> = {
    collected: '已入库',
    body: body
      ? facts.contentBasis === 'full_article' && facts.contentLength < BODY_MIN_CHARS
        ? '来源标注为全文'
        : `正文 ${facts.contentLength} 字`
      : '仅 RSS 摘要',
    facts: facts.hasSevenElements ? '七要素齐全' : '未提取',
    sources: sources
      ? `${facts.eventArticleCount} 篇报道 / ${facts.eventIndependentSourceCount} 个独立来源`
      : linked
        ? '仅 1 篇报道'
        : facts.outsideEventWindow
          ? '早于事件归档窗口'
          : '未归入事件',
    verified: verified
      ? `${facts.verifiedEvidenceCount} 条证据定位成功 / ${facts.eventIndependentSourceCount} 个独立来源`
      : '未交叉核验',
    analyzed: facts.hasAiAnalysis ? '已生成并标注推断' : '未生成',
    archived: archived ? '含主张与时间线' : '档案未齐',
  };

  const stages = PROCESSING_STAGES.map((stage) => ({
    key: stage.key,
    label: stage.label,
    done: done[stage.key],
    basis: done[stage.key] ? basis[stage.key] : '',
  }));

  let stageIndex = 0;
  for (let i = 0; i < PROCESSING_STAGE_KEYS.length; i += 1) {
    if (done[PROCESSING_STAGE_KEYS[i]]) stageIndex = i;
    else break;
  }
  const stage = PROCESSING_STAGE_KEYS[stageIndex];
  const blockedAt = PROCESSING_STAGE_KEYS[stageIndex + 1] ?? null;

  const outOfWindow = Boolean(facts.outsideEventWindow) && !facts.eventId;
  const blockedReason = !blockedAt
    ? ''
    : blockedAt === 'body'
      ? '正文还没抓到，解读只能依据 RSS 摘要'
      : blockedAt === 'facts'
        ? '正文已有，但还没抽取七要素事实'
        : blockedAt === 'sources'
          ? outOfWindow
            ? '这篇早于事件归档窗口（近 14 天），按设计不参与事件聚类'
            : '还没有找到同一事件的其他报道'
          : blockedAt === 'verified'
            ? '独立来源或可定位证据不足，暂不能称"已核验"'
            : blockedAt === 'analyzed'
              ? '证据链已就绪，还没生成 AI 解读'
              : '事件档案还缺主张或时间线';

  const def = PROCESSING_STAGES[Math.min(stageIndex + 1, PROCESSING_STAGES.length - 1)];

  return {
    stage,
    stageIndex,
    stages,
    blockedAt,
    blockedReason,
    nextAction:
      outOfWindow && blockedAt === 'sources'
        ? '仅作历史资料保留；事件档案只覆盖近 14 天内的报道。'
        : blockedAt
          ? def.nextAction
          : '持续跟踪后续报道与更新。',
    retryable: blockedAt === 'body' && facts.contentLength < BODY_MIN_CHARS,
  };
}

/** 处理状态的单字缩写（卡片上的小徽标用）。 */
export const PROCESSING_STAGE_SHORT: Record<ProcessingStageKey, string> = {
  collected: '采集',
  body: '正文',
  facts: '事实',
  sources: '来源',
  verified: '核验',
  analyzed: '解读',
  archived: '建档',
};

/**
 * 信号共振打分公式 —— 双端唯一来源。
 *
 * arrivalPanels.analyzePair（前端）负责预处理（标签提取、Jaccard 相似度），
 * 核心加权公式与分级阈值只在本模块定义。服务端快照若派生 crossEvent，
 * 必须引用本模块，禁止复制权重或阈值（防双端漂移）。
 */

export interface ResonancePairInput {
  /** 共享标签占比：shared / min(tagsA.length, tagsB.length) */
  sharedTagRatio: number;
  /** 标题+摘要 bigram Jaccard 相似度（0-1） */
  contentSimilarity: number;
  /** 两端均携带 AI 深层因果字段 */
  bothDeep: boolean;
  /** 两端主分类一致 */
  sameCategory: boolean;
}

/** 各信号分量的满分权重（总分 100）。 */
export const RESONANCE_WEIGHTS = { tag: 30, content: 40, deep: 15, sameCategory: 10 } as const;

/** 相似度低于该值视为弱重叠，内容项按缩放系数打折。 */
export const RESONANCE_CONTENT_FLOOR = 0.05;
export const RESONANCE_LOW_SIM_SCALE = 0.35;

/** 分级阈值：≥76 突变级共振，≥46 结构级交汇，否则周期级传导。 */
export const RESONANCE_LEVEL_THRESHOLDS = { breakout: 76, structural: 46 } as const;

const clamp100 = (value: number) => Math.max(0, Math.min(100, value));

export interface ResonanceBreakdown {
  /** 共享标签项得分（满分 30） */
  tag: number;
  /** 文本相似项得分（满分 40） */
  content: number;
  /** 深层字段项得分（满分 15） */
  deep: number;
  /** 同分类项得分（满分 10） */
  category: number;
}

/** 分项得分，用于 UI 拆解展示；各项之和四舍五入后即 resonanceScoreOf。 */
export function resonanceBreakdownOf(input: ResonancePairInput): ResonanceBreakdown {
  const { sharedTagRatio, contentSimilarity, bothDeep, sameCategory } = input;
  const contentTerm =
    contentSimilarity > RESONANCE_CONTENT_FLOOR
      ? contentSimilarity
      : contentSimilarity * RESONANCE_LOW_SIM_SCALE;
  return {
    tag: RESONANCE_WEIGHTS.tag * sharedTagRatio,
    content: RESONANCE_WEIGHTS.content * contentTerm,
    deep: RESONANCE_WEIGHTS.deep * (bothDeep ? 1 : 0),
    category: RESONANCE_WEIGHTS.sameCategory * (sameCategory ? 0.5 : 0),
  };
}

/** 信号共振分：加权统计量，不是因果强度，也不是概率。 */
export function resonanceScoreOf(input: ResonancePairInput): number {
  const parts = resonanceBreakdownOf(input);
  return Math.round(
    clamp100(parts.tag + parts.content + parts.deep + parts.category),
  );
}

export type ResonanceLevel = "突变级共振" | "结构级交汇" | "周期级传导";

export function resonanceLevelOf(score: number): ResonanceLevel {
  return score >= RESONANCE_LEVEL_THRESHOLDS.breakout
    ? "突变级共振"
    : score >= RESONANCE_LEVEL_THRESHOLDS.structural
      ? "结构级交汇"
      : "周期级传导";
}

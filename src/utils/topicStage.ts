/**
 * 母题阶段（stage）动态派生规则表 —— 唯一来源。
 *
 * 预设母题的 stage 不再硬编码，而由语料信号按本规则表确定：
 * 信号全部来自可见统计（近 7 天匹配篇数 / 独立信源数 / 矛盾证据篇数），
 * 不涉及 AI 推断；阈值调整只改这里，测试在 scripts/unit.test.ts。
 */

export type DerivedTopicStage = 'early' | 'debate' | 'breakout';

export interface TopicStageSignals {
  /** 近 7 天（含今日）匹配文章篇数 */
  recentCount: number;
  /** 近 7 天独立信源数（sourceGroupKey 去重） */
  recentSourceCount: number;
  /** 近 7 天含矛盾/挫折证据的文章篇数 */
  conflictCount: number;
}

/** 矛盾/挫折证据词表：出现即计为该篇存在冲突性证据（标题+摘要+一句话判断）。 */
export const CONFLICT_EVIDENCE_TERMS = [
  '分歧',
  '争议',
  '质疑',
  '推迟',
  '低于预期',
  '未达',
  '受阻',
  '放缓',
  '诉讼',
  '调查',
  '召回',
  '罚款',
  '失败',
  '警告',
  '反对',
] as const;

/**
 * 规则表（自上而下，先判 breakout 再判 debate）：
 * - breakout：近 7 天 ≥6 篇 且 ≥3 个独立信源 —— 多信源快速升温；
 * - debate：近 7 天 ≥2 篇 且（≥2 个独立信源 或 出现矛盾/挫折证据）—— 稳定发酵或出现对抗性信号；
 * - early：其余 —— 语料中只是零星信号，母题仍处早期。
 */
export function deriveTopicStage(signals: TopicStageSignals): DerivedTopicStage {
  const { recentCount, recentSourceCount, conflictCount } = signals;
  if (recentCount >= 6 && recentSourceCount >= 3) return 'breakout';
  if (recentCount >= 2 && (recentSourceCount >= 2 || conflictCount >= 1)) return 'debate';
  return 'early';
}

/** 统计一篇文章是否含矛盾/挫折证据词（大小写不敏感的包含匹配）。 */
export function hasConflictEvidence(text: string): boolean {
  const lower = String(text || '').toLowerCase();
  return CONFLICT_EVIDENCE_TERMS.some((term) => lower.includes(term.toLowerCase()));
}

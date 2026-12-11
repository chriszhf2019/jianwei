import type { PredictionContract } from '../types';

/**
 * 判错复盘：故障树式的无责归因。
 *
 * 借航空业事故调查的做法：判错了不写"我错了"，而是把错误定位到判断链上的某一环——
 * 取数、取证、框架、赋值、口径、时点、结算，或如实承认纯属运气。
 * 复盘只问"哪一环"，不问"谁的错"；每条契约只写一次、不可修改。
 * 归因分布满 10 条才报占比，防止用两三次复盘总结出"经验"。
 */

export type PostmortemStage =
  | 'facts'
  | 'evidence'
  | 'frame'
  | 'probability'
  | 'criteria'
  | 'timing'
  | 'adjudication'
  | 'random';

export const POSTMORTEM_MIN_SAMPLE = 10;

export const POSTMORTEM_STAGES: ReadonlyArray<{
  key: PostmortemStage;
  label: string;
  hint: string;
}> = [
  { key: 'facts', label: '取数', hint: '结构化事实抽取错或漏：把转述当事实、没识别出新事实' },
  { key: 'evidence', label: '取证', hint: '证据强度看错：单一来源当结论、漏掉相反证据' },
  { key: 'frame', label: '框架', hint: '假说列少了：反面说法没进竞争假说矩阵、没考虑第三种可能' },
  { key: 'probability', label: '赋值', hint: '方向看对了，概率给偏了：太满或太保守' },
  { key: 'criteria', label: '口径', hint: '命题本身有歧义或不可证伪，到期怎么算都能解释' },
  { key: 'timing', label: '时点', hint: '结论本身没错，但验证窗口没对准：到期太早或太晚' },
  { key: 'adjudication', label: '结算', hint: '结果录入或复核出错：证据找错、判定口径执行错' },
  { key: 'random', label: '运气', hint: '各环节都做对了，结果仍出乎意料；世界本身有随机性' },
];

export const POSTMORTEM_STAGE_MAP = new Map(POSTMORTEM_STAGES.map((item) => [item.key, item]));

export interface PostmortemRecord {
  contractId: string;
  stages: PostmortemStage[];
  note: string;
  createdAt: string;
  integrityValid: boolean;
}

/** 可复盘 = 已结算、双人确认、且用户这一侧判错；只有判错的题才需要查故障树。 */
export function isPostmortemEligible(contract: PredictionContract): boolean {
  if (contract.status !== 'verified_hit_ai' && contract.status !== 'verified_both_miss') return false;
  return contract.reviewStatus === 'confirmed';
}

export interface PostmortemStageCount {
  key: PostmortemStage;
  label: string;
  count: number;
  /** 占已复盘条数的比例（百分比，一位小数）；未达门槛为 null。 */
  share: number | null;
}

export interface PostmortemStats {
  /** 可复盘的错判契约数。 */
  eligible: number;
  /** 已写复盘（完整性通过）的条数。 */
  attributed: number;
  /** 归因只有"运气"的条数。 */
  randomOnly: number;
  /** 排除纯运气后的条数：流程上有环节可查。 */
  avoidable: number;
  /** 复盘覆盖率（百分比，一位小数）。 */
  coverage: number | null;
  stageCounts: PostmortemStageCount[];
  topStage: PostmortemStageCount | null;
  gateMet: boolean;
}

export function buildPostmortemStats(
  contracts: PredictionContract[],
  records: PostmortemRecord[]
): PostmortemStats {
  const eligibleIds = new Set(
    contracts.filter(isPostmortemEligible).map((contract) => contract.id)
  );
  const valid = records.filter(
    (record) => record.integrityValid && eligibleIds.has(record.contractId)
  );
  const attributed = valid.length;
  const gateMet = attributed >= POSTMORTEM_MIN_SAMPLE;
  const counts = new Map<PostmortemStage, number>();
  valid.forEach((record) => {
    record.stages.forEach((stage) => counts.set(stage, (counts.get(stage) || 0) + 1));
  });
  const stageCounts = POSTMORTEM_STAGES.map((item) => {
    const count = counts.get(item.key) || 0;
    return {
      key: item.key,
      label: item.label,
      count,
      // 多选归因：占比之和可能超过 100%，它回答的是"这一环出现过几次"。
      share: gateMet && attributed > 0 ? Math.round((count / attributed) * 1000) / 10 : null,
    };
  });
  const top = [...stageCounts].sort((left, right) => right.count - left.count)[0] || null;
  return {
    eligible: eligibleIds.size,
    attributed,
    randomOnly: valid.filter((record) => record.stages.length === 1 && record.stages[0] === 'random')
      .length,
    avoidable: valid.filter((record) => record.stages.some((stage) => stage !== 'random')).length,
    coverage:
      eligibleIds.size > 0 ? Math.round((attributed / eligibleIds.size) * 1000) / 10 : null,
    stageCounts,
    topStage: top && top.count > 0 ? top : null,
    gateMet,
  };
}

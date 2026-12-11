import type { PredictionContract } from '../types';

/**
 * AAR（行动后复盘）卡：借军队与航空的 After-Action Review，对每一条已结算的契约做四问——
 * 当时预期什么、实际发生了什么、差异为什么、保持什么 / 改进什么。
 * 与判错复盘（故障树）分工：AAR 对所有已结算契约开放，讲的是"这次行动的落差"；
 * 判错复盘只对双人确认的错判开放，讲的是"判断链哪一环断了"。
 */

export const AAR_MIN_SAMPLE = 10;
export const AAR_MIN_NOTE = 2;

export type AarSurprise = 'as_expected' | 'better' | 'worse';

export const AAR_SURPRISES: ReadonlyArray<{
  key: AarSurprise;
  label: string;
  hint: string;
}> = [
  { key: 'as_expected', label: '与预期一致', hint: '结果落在当时判断的范围内，没有明显落差' },
  { key: 'better', label: '比预期好', hint: '发生了当时觉得不太可能发生的事' },
  { key: 'worse', label: '比预期差', hint: '本以为会发生，结果落空' },
];

export const AAR_SURPRISE_MAP = new Map(AAR_SURPRISES.map((item) => [item.key, item]));

export function isAarSurprise(value: unknown): value is AarSurprise {
  return value === 'as_expected' || value === 'better' || value === 'worse';
}

export interface AarRecord {
  contractId: string;
  surprise: AarSurprise;
  why: string;
  keep: string;
  improve: string;
  createdAt: string;
  integrityValid: boolean;
}

export interface AarStats {
  /** 可复盘的契约：已结算且有结果证据。 */
  eligible: number;
  /** 已完成、且完整性校验通过的 AAR 条数。 */
  recorded: number;
  /** 覆盖率（百分数）；无可复盘契约时为 null。 */
  coverage: number | null;
  gateMet: boolean;
  counts: Array<{ key: AarSurprise; label: string; count: number; share: number | null }>;
  topSurprise: { key: AarSurprise; label: string; count: number } | null;
}

export function isAarEligible(contract: {
  status: PredictionContract['status'];
  actualOutcome?: string;
}): boolean {
  return contract.status !== 'pending' && Boolean(String(contract.actualOutcome || '').trim());
}

/** 用户当时的"正面兑现概率"：方向为负面时概率要翻转，否则把 80% 看空当成看多。 */
function userPositiveProbability(contract: PredictionContract): number {
  const confidence = Number(contract.userPred?.confidence ?? 50);
  const direction = contract.userPred?.direction;
  const value = direction === 'negative' ? 100 - confidence : confidence;
  return Math.max(0, Math.min(100, Number.isFinite(value) ? value : 50));
}

/** 按"预期概率 vs 实际结果"给出默认落差选项；用户可改。 */
export function suggestSurprise(contract: PredictionContract): AarSurprise {
  const probability = userPositiveProbability(contract) / 100;
  const outcome = contract.status === 'verified_both_win' || contract.status === 'verified_hit_user' ? 1 : 0;
  const gap = outcome - probability;
  if (Math.abs(gap) <= 0.25) return 'as_expected';
  return gap > 0 ? 'better' : 'worse';
}

/** 统计只认与契约归属一致的、完整性通过的记录；10 条门槛前只累计次数，不报占比。 */
export function buildAarStats(
  contracts: PredictionContract[],
  records: AarRecord[],
): AarStats {
  const eligibleContracts = contracts.filter(isAarEligible);
  const eligibleIds = new Set(eligibleContracts.map((contract) => contract.id));
  const validRecords = records.filter(
    (record) => record.integrityValid && eligibleIds.has(record.contractId),
  );
  const seen = new Set<string>();
  const uniqueRecords = validRecords.filter((record) => {
    if (seen.has(record.contractId)) return false;
    seen.add(record.contractId);
    return true;
  });
  const recorded = uniqueRecords.length;
  const gateMet = recorded >= AAR_MIN_SAMPLE;
  const counts = AAR_SURPRISES.map((item) => {
    const count = uniqueRecords.filter((record) => record.surprise === item.key).length;
    return {
      key: item.key,
      label: item.label,
      count,
      share: gateMet && recorded > 0 ? Math.round((count / recorded) * 100) : null,
    };
  });
  const top = counts.reduce<null | (typeof counts)[number]>(
    (best, item) => (best === null || item.count > best.count ? item : best),
    null,
  );
  return {
    eligible: eligibleContracts.length,
    recorded,
    coverage:
      eligibleContracts.length > 0
        ? Math.round((recorded / eligibleContracts.length) * 100)
        : null,
    gateMet,
    counts,
    topSurprise: top && top.count > 0 ? { key: top.key, label: top.label, count: top.count } : null,
  };
}

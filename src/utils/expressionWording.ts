/**
 * 表达引擎 v1：按主张口径决定“这件事可以怎么说”。
 *
 * 只读已落库的 claimStatus（规则分类），不调用模型、不改原文标题、不判断事实真假。
 * 原则：只在口径明确时才给表述建议；口径冲突（宣布与否认并存等）一律说“口径不一”，
 * 未判定与非实质口径（unknown）不参与结论。
 */
import { CLAIM_STATUS_LABEL, type ClaimStatus } from './claimModality';

export type SubstantiveStatus = 'announced' | 'planned' | 'in_progress' | 'completed' | 'denied' | 'corrected';

export type EventWordingKey = SubstantiveStatus | 'contested';

export interface ModalityCounts {
  announced: number;
  planned: number;
  in_progress: number;
  completed: number;
  denied: number;
  corrected: number;
  unknown: number;
}

export interface EventWordingSummary {
  /** 结论口径；无任何实质口径时为 null（不替原文说话） */
  key: EventWordingKey | null;
  counts: ModalityCounts;
  substantive: number;
  /** 短标签，例如「已宣布」 */
  label: string;
  /** 可怎么表述的一句话 */
  phrase: string;
  /** 不能怎么说 */
  caution: string;
}

const AFFIRMATIVE: SubstantiveStatus[] = ['announced', 'planned', 'in_progress', 'completed'];

const WORDING: Record<EventWordingKey, { label: string; phrase: string; caution: string }> = {
  announced: {
    label: '已宣布',
    phrase: '已宣布，尚未确认落地',
    caution: '只能说“宣布了这件事”，不能说“已经落地/上线”。',
  },
  planned: {
    label: '计划中',
    phrase: '处于计划阶段，尚未发生',
    caution: '只能说“计划/将要做”，不能说“已经做了”。',
  },
  in_progress: {
    label: '进行中',
    phrase: '正在进行，尚未完成',
    caution: '可以说“正在进行”，不能说“已完成”。',
  },
  completed: {
    label: '已发生',
    phrase: '已有完成/交付表述',
    caution: '可以说“已发生”，但仍以证据引句为准。',
  },
  denied: {
    label: '否认/澄清',
    phrase: '相关说法已被否认或撤回',
    caution: '只能说“被否认”，不能当成事实成立。',
  },
  corrected: {
    label: '已更正',
    phrase: '原说法已被更正',
    caution: '以更正后的说法为准，不引用旧口径。',
  },
  contested: {
    label: '口径不一',
    phrase: '来源口径冲突，暂不下结论',
    caution: '宣布、推进与否认并存，等后续证据再表述。',
  },
};

export function emptyModalityCounts(): ModalityCounts {
  return { announced: 0, planned: 0, in_progress: 0, completed: 0, denied: 0, corrected: 0, unknown: 0 };
}

function isSubstantive(status: string): status is SubstantiveStatus {
  return status === 'announced' || status === 'planned' || status === 'in_progress' || status === 'completed' || status === 'denied' || status === 'corrected';
}

/** 只统计每条主张的 claimStatus；缺失或非法值按 unknown 计。 */
export function countClaimModalities(claims: Array<{ claimStatus?: string | null }>): ModalityCounts {
  const counts = emptyModalityCounts();
  for (const claim of claims) {
    const status = String(claim?.claimStatus || 'unknown');
    if (isSubstantive(status)) counts[status] += 1;
    else counts.unknown += 1;
  }
  return counts;
}

/**
 * 结论口径规则（确定、可复核）：
 * 1. 没有任何实质口径 → null；
 * 2. 否认与其相反的肯定口径（宣布/计划/进行中/已发生）并存 → 口径不一；
 * 3. 只有否认 → 否认/澄清；只有更正 → 已更正；
 * 4. 肯定口径按阶段取最靠后的一个：已发生 > 进行中 > 计划中 > 已宣布。
 */
export function summarizeEventModality(
  claims: Array<{ claimStatus?: string | null }>,
): EventWordingSummary | null {
  return summarizeModalityCounts(countClaimModalities(claims));
}

/** 已聚合好的口径计数 → 结论口径（与逐条主张版本同一套规则）。 */
export function summarizeModalityCounts(counts: ModalityCounts): EventWordingSummary | null {
  const substantive = (Object.keys(counts) as Array<keyof ModalityCounts>)
    .filter((key) => key !== 'unknown')
    .reduce((sum, key) => sum + counts[key], 0);
  if (substantive === 0) return null;

  const affirmative = AFFIRMATIVE.some((status) => counts[status] > 0);
  // 否认与肯定口径并存，或“更正”与其它口径并存：来源口径互相抵消，不下结论
  const conflict = (counts.denied > 0 && affirmative) || (counts.corrected > 0 && (affirmative || counts.denied > 0));
  let key: EventWordingKey;
  if (conflict) {
    key = 'contested';
  } else if (counts.denied > 0) {
    key = 'denied';
  } else if (counts.corrected > 0) {
    key = 'corrected';
  } else if (counts.completed > 0) {
    key = 'completed';
  } else if (counts.in_progress > 0) {
    key = 'in_progress';
  } else if (counts.planned > 0) {
    key = 'planned';
  } else {
    key = 'announced';
  }
  const wording = WORDING[key];
  return {
    key,
    counts,
    substantive,
    label: wording.label,
    phrase: wording.phrase,
    caution: wording.caution,
  };
}

/** 口径计数的一行文字，只列非零项，中文标签与主张徽章一致。 */
export function modalityCountsText(counts: ModalityCounts): string {
  const order: Array<keyof ModalityCounts> = [
    'announced',
    'planned',
    'in_progress',
    'completed',
    'denied',
    'corrected',
    'unknown',
  ];
  return order
    .filter((key) => counts[key] > 0)
    .map((key) => `${CLAIM_STATUS_LABEL[key as ClaimStatus]} ${counts[key]}`)
    .join(' · ');
}

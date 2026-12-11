/**
 * 多源一致性判定：先看样本量，再谈“方向是否一致”。
 *
 * 硬规则：distinct <= 1 时绝不输出“各家媒体方向一致”，
 * 只能提示“单一信源，无法交叉印证”。
 */
import { sourceGroupKey } from './sourceGrouping';

export interface SourceItem {
  sourceName: string;
  tier: string;
  stance?: string;
  verified?: boolean;
  excerpt?: string;
  /** 证据原文链接；有链接仅代表可点击核验，不代表平台已确认内容。 */
  url?: string;
  role?: string;
  isAttribution?: boolean;
}

export interface SourceConsensus {
  total: number;
  distinct: number;
  pos: number;
  neg: number;
  neu: number;
  warn: number;
  tier1: number;
  tier2: number;
  tier3: number;
  diffusion: number;
  singleSource: boolean;
  dissent: Array<{ sourceName: string; stance?: string; excerpt?: string }>;
  verdict: string;
}

export function mediaConsensusModel(list: SourceItem[]): SourceConsensus {
  let pos = 0, neg = 0, neu = 0, warn = 0, tier1 = 0, tier2 = 0, tier3 = 0;
  const dissent: Array<{ sourceName: string; stance?: string; excerpt?: string }> = [];
  const groups = new Set<string>();

  for (const item of list) {
    const stance = item.stance || '';
    if (stance === '正面') pos += 1;
    else if (stance === '负面') { neg += 1; dissent.push(item); }
    else if (stance === '预警') { warn += 1; dissent.push(item); }
    else neu += 1;

    const tier = item.tier || '';
    if (/Tier 1|一级/.test(tier)) tier1 += 1;
    else if (/Tier 2|二级/.test(tier)) tier2 += 1;
    else if (/Tier 3|三级/.test(tier)) tier3 += 1;

    groups.add(sourceGroupKey(item.sourceName, '') || String(item.sourceName || '').toLowerCase());
  }

  const distinct = groups.size;
  const singleSource = distinct <= 1;
  let verdict: string;
  if (singleSource) {
    verdict = `当前仅收录单一信源（${list[0]?.sourceName || '未知'}），无法进行多方交叉印证，请保持审慎。`;
  } else if (dissent.length > 0) {
    verdict = `已追踪 ${distinct} 家信源，其中 ${dissent.length} 条相反/警示论调（${dissent
      .map((item) => item.stance)
      .join('、')}），需重点核对分歧。`;
  } else if (tier1 === 1) {
    verdict = `单一核心源（1 家 Tier 1）+ ${tier2 + tier3} 家编译/扩散源，方向基本一致；尚未见独立第二源或官方证伪。`;
  } else if (tier1 >= 2) {
    verdict = `${tier1} 家 Tier 1 核心源交叉佐证，方向基本一致，未见明显相反论调。`;
  } else {
    verdict = `已追踪 ${distinct} 家信源，方向基本一致，但缺少 Tier 1 一手源，建议继续溯源。`;
  }

  return {
    total: list.length,
    distinct,
    pos,
    neg,
    neu,
    warn,
    tier1,
    tier2,
    tier3,
    diffusion: tier2 + tier3,
    singleSource,
    dissent,
    verdict,
  };
}

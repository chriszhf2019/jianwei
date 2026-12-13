import { isAccountable, type Provenance } from './judgmentProvenance';

/**
 * 判断工件的统一词表 —— 双端唯一来源。
 *
 * 现状清点（2026-12-12）：界面上有 12 个状态词在描述 4 件事，散落在最多 39 个组件文件里，
 * `src/shared` 与 `src/config` 下没有任何一处定义。结果是同一件事在首页叫「信源 3」、
 * 在徽章里叫「多源」、在案卷里叫「强」、在情报中心叫「独立来源」，
 * 用户无法判断它们是同一个意思还是四个不同的保证。
 *
 * 本模块只定义两件事：**证据轴**（这条内容有几分依据）和**缺口动作**（差什么才能升级）。
 *
 * 为什么不是一根轴：上一版设计把「逐字核验 / 多源 / 单源 / 规则推断」排成 T1–T4，
 * 但「规则生成」和「只有单一来源」是两个正交的事实——一篇文章可以同时是
 * 多源印证且仅由规则提取。压成一根轴会让「规则生成」看起来像"证据更弱"，
 * 而它真正的问题是"没有人/模型为这句话负责"。因此分成两轴，各自显示。
 * 生成方式那一轴见 judgmentProvenance.ts。
 */

export type EvidenceTier = 'verified' | 'corroborated' | 'single-source';

/**
 * 字母档：证据轴的站内显示别名，不是第二套判据。
 * 哪个字母对应哪个档位由 `gradeLetterOf` 唯一决定，任何面板不得自行重排。
 */
export type GradeLetter = 'A' | 'B' | 'C' | 'D';

export function gradeLetterOf(tier: EvidenceTier, independentSources: number): GradeLetter {
  if (tier === 'verified') return independentSources >= 2 ? 'A' : 'C';
  if (tier === 'corroborated') return 'B';
  return 'D';
}

/** 证据轴的强弱顺序：数值越大依据越硬。用于排序，不用于展示。 */
export const EVIDENCE_TIER_STRENGTH: Record<EvidenceTier, number> = {
  'single-source': 1,
  corroborated: 2,
  verified: 3,
};

export const EVIDENCE_TIER_LABEL: Record<EvidenceTier, string> = {
  verified: '已逐字核验',
  corroborated: '多源印证',
  'single-source': '单源',
};

/** 徽章副题：独立来源数，只有多源以上才值得显式报数。 */
export function tierCountSuffix(tier: EvidenceTier, independentSources: number): string {
  return tier === 'verified' || independentSources >= 2 ? `· ${independentSources} 源` : '';
}

/**
 * 旧档位词归一。案卷引擎（`strong/medium/weak`）已删除，但它写过持久化快照：
 * `EvidenceSnapshot.grade` 与 `EventOutcomeRecord.grade` 里可能仍有这三个字。
 *
 * 映射按"哪个桶接得住哪个事实"定，不按字面强弱：`strong` 曾要求有官方/一手文件，
 * 那是逐字核验之外的另一件事，最接近的现有档位是 corroborated（多源）而非 verified
 * （verified 只由引文逐字命中决定，快照里没有这个信息，不能凭空升档）。
 * 库里这三张表当前都是 0 行（2026-12-12 实测），此函数只为历史快照兜底。
 */
export function tierFromLegacyGrade(value?: string | null): EvidenceTier | null {
  switch (String(value || '').trim()) {
    case 'verified':
    case 'quote_verified':
      return 'verified';
    case 'corroborated':
    case 'multi-source':
      return 'corroborated';
    case 'single-source':
      return 'single-source';
    case 'strong':
    case 'medium':
      return 'corroborated';
    case 'weak':
      return 'single-source';
    default:
      return null;
  }
}

/**
 * 逐字核验的唯一判据。此前这个谓词有 5 份拷贝、两种口径：
 * `evidenceGrade` / `eventEngines` / `eventTimeline` / `WorldSituationBoard` 只认
 * `quote_verified`，而 `processingPipeline` 与 `verificationStatus` 额外认 `verified`。
 * 差别不影响今天的库（见下），但两套口径迟早会说出不同的话，所以收到一处。
 *
 * 实测（2026-12-12）：库内 815 条 evidence 的 verification **全是 `paraphrase`**，
 * 一条 `quote_verified` 都没有。也就是说 verified 档当前为空，全库证据上限是
 * corroborated。合并判据不改变这个数字，只是让它只由一处决定。
 */
const VERBATIM_ALIASES_LIST = ['quote_verified', 'verified'] as const;
const VERBATIM_ALIASES = new Set<string>(VERBATIM_ALIASES_LIST);

/** 给 SQL 用的字面量清单（站内唯一一份）：任何 `verification IN (...)` 都必须从这里取。 */
export const VERBATIM_VERIFICATION_VALUES: readonly string[] = VERBATIM_ALIASES_LIST;

export function isVerbatimQuote(entry: { verification?: string | null; verificationStatus?: string | null }): boolean {
  const value = String(entry.verification ?? entry.verificationStatus ?? '').trim();
  return VERBATIM_ALIASES.has(value);
}

export function countVerbatimQuotes(
  entries: Array<{ verification?: string | null; verificationStatus?: string | null }> | undefined
): number {
  if (!Array.isArray(entries)) return 0;
  return entries.filter(isVerbatimQuote).length;
}

/**
 * 判定证据轴。
 *
 * 顺序刻意是「核验 > 多源 > 单源」：引文逐字对上原文，比有几家媒体转载更接近事实；
 * 反过来，多源转载同一通稿也不算印证——那由调用方在 independentSources 里排除同集团来源。
 */
export function evidenceTierOf(input: {
  quoteVerified: boolean;
  independentSources: number;
}): EvidenceTier {
  if (input.quoteVerified) return 'verified';
  if (input.independentSources >= 2) return 'corroborated';
  return 'single-source';
}

/**
 * 缺口动作：这条内容还差什么，以及用户点哪里能补上。
 *
 * 这是「入口由内容生成，不由导航栏生成」的落点——547 个单源事件就意味着
 * 首页该有 547 个「查来源」入口，而不是在二级标签里藏一个没人找到的面板。
 */
export type JudgmentTarget = 'source-check' | 'quote-verify' | 'predict' | 'review';

export interface JudgmentGap {
  action: string;
  target: JudgmentTarget;
  /** 说清差什么，供 tooltip 与空态文案共用同一句话 */
  missing: string;
}

/**
 * 只看证据轴的缺口。
 *
 * `judgmentGapOf` 会把"缺责任主体"排在最前，那是这条内容的主行动；但徽标要说的是
 * 证据轴还差什么，第二轴另有 PROVENANCE_NOTE 承担。分开是有实测依据的：
 * 2026-12-12 库里 549 条活跃主张的 generated_by 全是 deterministic，
 * 若徽标只用 judgmentGapOf，547 个事件的下一步全都会写成"看生成依据"，
 * "查来源 / 核对原文" 一个都出不来。
 */
export function evidenceGapOf(tier: EvidenceTier): JudgmentGap | null {
  if (tier === 'single-source') {
    return { action: '查来源', target: 'source-check', missing: '只有一个独立来源在说，可能是通稿或单方陈述。' };
  }
  if (tier === 'corroborated') {
    return { action: '核对原文', target: 'quote-verify', missing: '多家在说，但引文尚未逐字对上原文。' };
  }
  return null;
}

export function judgmentGapOf(tier: EvidenceTier, provenance: Provenance): JudgmentGap | null {
  if (!isAccountable(provenance)) {
    return {
      action: '看生成依据',
      target: 'quote-verify',
      missing:
        provenance === 'rule'
          ? '这条结论由规则拼装，没有模型或人工为其负责。'
          : '这条结论没有记录生成来源，按规则拼装处理。',
    };
  }
  return evidenceGapOf(tier);
}

/** 同一屏里两条内容谁该排在前面。 */
export function compareByEvidence(
  a: { tier: EvidenceTier; provenance: Provenance },
  b: { tier: EvidenceTier; provenance: Provenance }
): number {
  // 无责任主体的内容不参与"依据更硬"的比较，一律靠后：它回答的是"系统整理到哪一步"，
  // 不是"世界发生了什么"，排前面会把管道状态伪装成新闻价值。
  const aDemoted = isAccountable(a.provenance) ? 1 : 0;
  const bDemoted = isAccountable(b.provenance) ? 1 : 0;
  if (aDemoted !== bDemoted) return bDemoted - aDemoted;
  return EVIDENCE_TIER_STRENGTH[b.tier] - EVIDENCE_TIER_STRENGTH[a.tier];
}

/**
 * 旧状态词的归处。重构组件文案时以此为准：同一个事实只允许一种说法，
 * 新面板要加说法就先改这里。
 */
export const LEGACY_STATUS_WORDS: Record<string, string> = {
  多源: 'evidenceTier=corroborated',
  独立来源: 'evidenceTier=corroborated（计数，不是标签）',
  单源: 'evidenceTier=single-source',
  转载: '同集团转载，不计入独立来源',
  已核验: 'evidenceTier=verified',
  待核验: 'judgmentGap → 核对原文',
  未校准: '生成方式：模型自评分，非概率',
  仅摘要: '管道状态：未抓全文',
  脱水: '管道状态：已生成摘要层',
  通俗: '管道状态：已生成通俗层',
  离线: '管道状态：已存本地',
  规则提示: 'provenance=rule',
};

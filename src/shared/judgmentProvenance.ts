/**
 * 生成方式（provenance）—— 与证据轴正交的第二根轴。
 *
 * 证据轴回答"有几家、核过没有"；生成方式回答"这句话是谁说的"。
 * 二者不能合成一个等级：一篇被三家独立报道、但结论是关键词拼装出来的文章，
 * 事实基础是硬的，责任主体是缺的。混在一起显示，用户就会以为规则拼装
 * 只是"证据少一点"，而不是"没有人为这句话负责"。
 *
 * 输入来自 `article.aiFieldMeta[field]`：由 withLegacyAiMetadata 补齐的旧数据
 * 会被标成 provider='unknown' / promptVersion='legacy-unversioned'，
 * 那属于"来源不明"，不是"模型生成"。
 */

export type Provenance = 'model' | 'rule' | 'unknown';

export interface ProvenanceInput {
  provider?: string;
  model?: string;
  promptVersion?: string;
}

export const PROVENANCE_LABEL: Record<Provenance, string> = {
  model: '模型生成',
  rule: '规则拼装',
  unknown: '来源不明',
};

/** 统一提示语：非模型生成的派生字段必须带这句，界面上不得各写各的。 */
export const PROVENANCE_NOTE: Record<Provenance, string> = {
  model: '',
  rule: '规则提示，非 AI 结论',
  unknown: '生成来源未记录，按规则提示处理',
};

const REAL_PROVIDERS = new Set(['gemini', 'deepseek', 'openai', 'anthropic', 'google']);

export function provenanceOf(meta?: ProvenanceInput | null): Provenance {
  const provider = String(meta?.provider || '').trim().toLowerCase();
  const promptVersion = String(meta?.promptVersion || '').trim();
  if (!provider) return 'unknown';
  if (!REAL_PROVIDERS.has(provider)) return 'unknown';
  if (provider === 'unknown' || /legacy-unversioned/i.test(promptVersion)) return 'unknown';
  return 'model';
}

/**
 * 从 `generatedBy` 推导（claims / analyses 上的字段，取值 human | model | deterministic）。
 *
 * 与 `provenanceOf` 是两条不同的证据：一条走 aiFieldMeta 的 provider/promptVersion，
 * 一条走记录自己声明的生成方式。这里只用于"有没有责任主体"的判断，
 * 不用于渲染 PROVENANCE_LABEL —— 人工撰写会被归到 accountable 一侧，
 * 若界面要区分"模型生成"与"人工撰写"，应直接读 generatedBy 而不是本函数。
 */
export function provenanceFromGenerator(generatedBy?: string | null): Provenance {
  const value = String(generatedBy || '').trim().toLowerCase();
  if (value === 'model' || value === 'human') return 'model';
  if (value === 'deterministic' || value === 'rule') return 'rule';
  return 'unknown';
}

/** 一组条目里只要有一个由真实模型负责，这批内容就算有 accountable 主体。 */
export function provenanceOfGroup(generatedByList: Array<string | null | undefined>): Provenance {
  const values = (generatedByList || []).map(provenanceFromGenerator);
  if (values.includes('model')) return 'model';
  if (values.includes('rule')) return 'rule';
  return 'unknown';
}

/**
 * 有没有责任主体。只有真实模型（或人工）为这句话负责时才算"可负责"。
 * 排序与推荐位用它把规则拼装 / 来源不明的内容降后——不是因为它证据少，
 * 而是因为它不该被当成一个判断来消费。
 */
export function isAccountable(provenance: Provenance): boolean {
  return provenance === 'model';
}

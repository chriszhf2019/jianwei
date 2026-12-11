/**
 * 首页「每日重点」排序权重单点定义。
 *
 * 设计原则：
 * 1. 所有硬编码分值集中在此，界面与测试引用同一份配置，避免「代码一套、说明一套」；
 * 2. 新鲜度只做加分，实质性信号（多源、矛盾证据、深度解读、身份相关、高信号标签）决定是否进入「重点」；
 * 3. 允许传入自定义权重做回归测试或后续灰度调整，默认值保持现有线上口径不变。
 */

export interface DailyRankingWeights {
  recency: {
    within6h: number;
    within24h: number;
    within72h: number;
    within7d: number;
  };
  materiality: {
    independentSources2: number;
    independentSources3: number;
    contradictionPerItem: number;
    contradictionCap: number;
    sevenElements: number;
    aiInterpretation: number;
    personaMatch: number;
    highSignalTag: number;
    stateChanged: number;
  };
  thresholds: {
    high: number;
    watch: number;
  };
  /** 无任何实质信号时，纯时效条目的得分上限 */
  noMaterialCap: number;
  /** 无实质信号时新鲜度的折算系数 */
  noMaterialRecencyMultiplier: number;
  totalCap: number;
  /** 全部成员都只有 RSS 摘要时的重要性上限：可以进信息流，但不能靠新鲜度挤进「值得关注」 */
  rssSummaryCap: number;
}

export const DEFAULT_DAILY_RANKING_WEIGHTS: DailyRankingWeights = {
  recency: {
    within6h: 36,
    within24h: 28,
    within72h: 16,
    within7d: 6,
  },
  materiality: {
    independentSources2: 26,
    independentSources3: 8,
    contradictionPerItem: 6,
    contradictionCap: 12,
    sevenElements: 14,
    aiInterpretation: 10,
    personaMatch: 14,
    highSignalTag: 14,
    stateChanged: 6,
  },
  thresholds: {
    high: 70,
    watch: 50,
  },
  noMaterialCap: 42,
  noMaterialRecencyMultiplier: 0.9,
  totalCap: 100,
  // 44 分低于「值得关注」阈值 50：只有 RSS 摘要的事件最多算「常规更新 / 待补充正文」。
  rssSummaryCap: 44,
};

/** 把后台保存的任意输入合并回默认值；非法/负数一律回落默认，保证线上口径可控。 */
export function sanitizeDailyRankingWeights(input: unknown): DailyRankingWeights {
  const defaults = DEFAULT_DAILY_RANKING_WEIGHTS;
  const source = input && typeof input === 'object' ? (input as Record<string, any>) : {};
  const num = (value: unknown, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };
  return {
    recency: {
      within6h: num(source.recency?.within6h, defaults.recency.within6h),
      within24h: num(source.recency?.within24h, defaults.recency.within24h),
      within72h: num(source.recency?.within72h, defaults.recency.within72h),
      within7d: num(source.recency?.within7d, defaults.recency.within7d),
    },
    materiality: {
      independentSources2: num(source.materiality?.independentSources2, defaults.materiality.independentSources2),
      independentSources3: num(source.materiality?.independentSources3, defaults.materiality.independentSources3),
      contradictionPerItem: num(source.materiality?.contradictionPerItem, defaults.materiality.contradictionPerItem),
      contradictionCap: num(source.materiality?.contradictionCap, defaults.materiality.contradictionCap),
      sevenElements: num(source.materiality?.sevenElements, defaults.materiality.sevenElements),
      aiInterpretation: num(source.materiality?.aiInterpretation, defaults.materiality.aiInterpretation),
      personaMatch: num(source.materiality?.personaMatch, defaults.materiality.personaMatch),
      highSignalTag: num(source.materiality?.highSignalTag, defaults.materiality.highSignalTag),
      stateChanged: num(source.materiality?.stateChanged, defaults.materiality.stateChanged),
    },
    thresholds: {
      high: num(source.thresholds?.high, defaults.thresholds.high),
      watch: num(source.thresholds?.watch, defaults.thresholds.watch),
    },
    noMaterialCap: num(source.noMaterialCap, defaults.noMaterialCap),
    noMaterialRecencyMultiplier: num(
      source.noMaterialRecencyMultiplier,
      defaults.noMaterialRecencyMultiplier
    ),
    totalCap: num(source.totalCap, defaults.totalCap),
    rssSummaryCap: num(source.rssSummaryCap, defaults.rssSummaryCap),
  };
}

export interface DailyEventSignals {
  ageHours: number;
  /** 全部成员都只有 RSS 摘要（未取正文、未生成深度解读） */
  rssSummaryOnly?: boolean;
  independentSources: number;
  contradictionCount: number;
  hasSevenElements: boolean;
  hasAiInterpretation: boolean;
  personaMatched: boolean;
  hasHighSignalTag: boolean;
  stateChanged: boolean;
}

/** 文章标签中可视为「高信号」的标签集合 */
export const HIGH_SIGNAL_RELATION_TAGS = [
  'policy',
  'regulation',
  'geopolitics',
  'supply_chain',
  'earnings',
  'corporate_event',
] as const;

export function recencyPoints(ageHours: number, weights: DailyRankingWeights = DEFAULT_DAILY_RANKING_WEIGHTS): number {
  const { recency } = weights;
  if (!Number.isFinite(ageHours) || ageHours < 0) return 0;
  if (ageHours <= 6) return recency.within6h;
  if (ageHours <= 24) return recency.within24h;
  if (ageHours <= 72) return recency.within72h;
  if (ageHours <= 24 * 7) return recency.within7d;
  return 0;
}

export interface DailyRankingScoreItem {
  key:
    | 'recency'
    | 'sources2'
    | 'sources3'
    | 'contradiction'
    | 'sevenElements'
    | 'aiInterpretation'
    | 'personaMatch'
    | 'highSignalTag'
    | 'stateChanged';
  label: string;
  points: number;
}

export interface DailyRankingScoreBreakdown {
  items: DailyRankingScoreItem[];
  /** 封顶前合计；封顶时大于 total */
  rawTotal: number;
  total: number;
  capped: 'noMaterial' | 'total' | 'rssOnly' | null;
}

/** 分项得分：界面「入选依据」直接展示每条加分与占比，计算与总分共用同一份逻辑。 */
export function describeRankingScoreBreakdown(
  signals: DailyEventSignals,
  weights: DailyRankingWeights = DEFAULT_DAILY_RANKING_WEIGHTS
): DailyRankingScoreBreakdown {
  const { materiality } = weights;
  const independent = Math.max(1, signals.independentSources);
  const items: DailyRankingScoreItem[] = [];
  let rawTotal = 0;
  if (independent >= 2) {
    items.push({ key: 'sources2', label: `${independent} 个独立来源`, points: materiality.independentSources2 });
    rawTotal += materiality.independentSources2;
  }
  if (independent >= 3) {
    items.push({ key: 'sources3', label: '≥3 个独立来源追加', points: materiality.independentSources3 });
    rawTotal += materiality.independentSources3;
  }
  if (signals.contradictionCount > 0) {
    const points = Math.min(
      materiality.contradictionCap,
      Math.max(0, signals.contradictionCount) * materiality.contradictionPerItem
    );
    if (points > 0) {
      items.push({ key: 'contradiction', label: `${signals.contradictionCount} 条矛盾证据`, points });
      rawTotal += points;
    }
  }
  if (signals.hasSevenElements) {
    items.push({ key: 'sevenElements', label: '已生成七要素', points: materiality.sevenElements });
    rawTotal += materiality.sevenElements;
  }
  if (signals.hasAiInterpretation) {
    items.push({ key: 'aiInterpretation', label: '含深度解读', points: materiality.aiInterpretation });
    rawTotal += materiality.aiInterpretation;
  }
  if (signals.personaMatched) {
    items.push({ key: 'personaMatch', label: '与关注身份相关', points: materiality.personaMatch });
    rawTotal += materiality.personaMatch;
  }
  if (signals.hasHighSignalTag) {
    items.push({ key: 'highSignalTag', label: '政策/监管/供应链等高信号标签', points: materiality.highSignalTag });
    rawTotal += materiality.highSignalTag;
  }
  if (signals.stateChanged) {
    items.push({ key: 'stateChanged', label: '事件状态有新变化', points: materiality.stateChanged });
    rawTotal += materiality.stateChanged;
  }

  const recency = recencyPoints(signals.ageHours, weights);
  const recencyLabel =
    signals.ageHours <= 6
      ? '6 小时内更新'
      : signals.ageHours <= 24
        ? '24 小时内更新'
        : signals.ageHours <= 72
          ? '3 天内更新'
          : signals.ageHours <= 24 * 7
            ? '7 天内更新'
            : '超过 7 天';
  if (rawTotal === 0) {
    const points = Math.round(recency * weights.noMaterialRecencyMultiplier);
    const total = Math.min(weights.noMaterialCap, points);
    if (points > 0) {
      items.push({ key: 'recency', label: `${recencyLabel}（无实质信号折算）`, points });
    }
    return { items, rawTotal: points, total, capped: total < points ? 'noMaterial' : null };
  }
  if (recency > 0) {
    items.push({ key: 'recency', label: recencyLabel, points: recency });
    rawTotal += recency;
  }
  let total = Math.min(weights.totalCap, rawTotal);
  let capped: DailyRankingScoreBreakdown['capped'] = total < rawTotal ? 'total' : null;
  // 只有 RSS 摘要、且仅单一来源的事件：新鲜度和标签照常展示，但不允许越过「值得关注」阈值。
  // 多来源的摘要仍可能构成真实事件，不在此限。
  if (signals.rssSummaryOnly && independent < 2 && total > weights.rssSummaryCap) {
    total = weights.rssSummaryCap;
    capped = 'rssOnly';
  }
  return { items, rawTotal, total, capped };
}

export function scoreDailyEvent(
  signals: DailyEventSignals,
  weights: DailyRankingWeights = DEFAULT_DAILY_RANKING_WEIGHTS
): number {
  return describeRankingScoreBreakdown(signals, weights).total;
}

/**
 * 证据可信度（与「重要性」分开计分）。
 *
 * 重要性回答「这件事有多值得看」，可信度回答「现有证据有多站得住」。
 * 只看可复核的信号：独立来源数、矛盾证据数、是否生成七要素、是否有深度解读；
 * 转述数量不计分。冲突越多分越低——有争议不等于可信。
 */
export interface EventCredibility {
  score: number;
  label: 'high' | 'medium' | 'low';
  labelText: string;
  reason: string;
}

export function scoreEventCredibility(signals: {
  independentSources: number;
  contradictionCount: number;
  hasSevenElements: boolean;
  hasAiInterpretation: boolean;
}): EventCredibility {
  const independent = Math.max(1, Number(signals.independentSources) || 1);
  let score = 20;
  if (independent >= 3) score += 40;
  else if (independent === 2) score += 30;
  else score += 10;
  if (signals.hasSevenElements) score += 10;
  if (signals.hasAiInterpretation) score += 5;
  score -= Math.min(20, Math.max(0, signals.contradictionCount) * 10);
  score = Math.max(0, Math.min(100, Math.round(score)));
  const label = score >= 70 ? 'high' : score >= 45 ? 'medium' : 'low';
  const labelText = label === 'high' ? '可信度高' : label === 'medium' ? '可信度中' : '可信度低';
  const parts = [`${independent} 个独立来源`];
  if (signals.hasSevenElements) parts.push('七要素齐全');
  if (signals.contradictionCount > 0) parts.push(`${signals.contradictionCount} 条矛盾证据扣分`);
  return { score, label, labelText, reason: parts.join(' · ') };
}

/** 重要性分级时的证据闸门：分数决定「值不值得看」，闸门决定「现有证据够不够格」 */
export interface ImportanceGate {
  credibilityLabel?: 'high' | 'medium' | 'low';
  /** 事件全部成员都只有 RSS 摘要 */
  summaryOnly?: boolean;
}

export interface ImportanceResult {
  importance: 'high' | 'watch' | 'routine';
  importanceLabel: string;
  /** 被闸门降级的原因；null 表示按分数原样分级 */
  gatedBy: 'credibility' | 'summaryOnly' | null;
}

/**
 * 分级规则（3.0.9）：
 * 1. 分数先定原始档位；
 * 2. 可信度决定档位上限：低 → 只能「待核验」，中 → 最高「值得关注」，高 → 才可能「重要变化」；
 * 3. 全部只有 RSS 摘要的事件最高到「值得关注」，不得成为「重要变化」。
 * 这样新鲜度再高也只能参与排序，不能单独把弱证据推成重点。
 */
export function classifyEventImportance(
  score: number,
  weights: DailyRankingWeights = DEFAULT_DAILY_RANKING_WEIGHTS,
  gate?: ImportanceGate
): ImportanceResult {
  let importance: ImportanceResult['importance'] =
    score >= weights.thresholds.high ? 'high' : score >= weights.thresholds.watch ? 'watch' : 'routine';
  let gatedBy: ImportanceResult['gatedBy'] = null;
  const order = { routine: 0, watch: 1, high: 2 } as const;
  if (gate?.credibilityLabel) {
    const cap = gate.credibilityLabel === 'high' ? 'high' : gate.credibilityLabel === 'medium' ? 'watch' : 'routine';
    if (order[importance] > order[cap]) {
      importance = cap;
      gatedBy = 'credibility';
    }
  }
  if (gate?.summaryOnly && importance === 'high') {
    importance = 'watch';
    gatedBy = 'summaryOnly';
  }
  const importanceLabel =
    importance === 'high'
      ? '重要变化'
      : importance === 'watch'
        ? '值得关注'
        : gatedBy === 'credibility' && gate?.credibilityLabel === 'low'
          ? '待核验'
          : '常规更新';
  return { importance, importanceLabel, gatedBy };
}

/** 把排序依据翻译成可展示的中文短句，供首页「入选依据」使用 */
export function describeRankingReasons(
  signals: DailyEventSignals,
  weights: DailyRankingWeights = DEFAULT_DAILY_RANKING_WEIGHTS
): string[] {
  const reasons: string[] = [];
  if (signals.independentSources >= 2) {
    reasons.push(`${signals.independentSources} 个独立来源`);
  }
  if (signals.contradictionCount > 0) {
    reasons.push(`${signals.contradictionCount} 条矛盾证据`);
  }
  if (signals.hasSevenElements) reasons.push('已生成七要素');
  if (signals.hasAiInterpretation) reasons.push('含深度解读');
  if (signals.personaMatched) reasons.push('与关注身份相关');
  if (signals.hasHighSignalTag) reasons.push('政策/监管/供应链等高信号标签');
  if (signals.stateChanged) reasons.push('事件状态有新变化');

  const recency = recencyPoints(signals.ageHours, weights);
  if (recency > 0) {
    if (signals.ageHours <= 6) reasons.push('6 小时内更新');
    else if (signals.ageHours <= 24) reasons.push('24 小时内更新');
    else if (signals.ageHours <= 72) reasons.push('3 天内更新');
    else reasons.push('7 天内更新');
  }

  if (reasons.length === 0) reasons.push('无实质信号，仅按发布时间排序');
  return reasons;
}

/** 证据层级：界面用一个徽标说明这条事件「靠什么证据站着」 */
export type EvidenceTier = 'cross_source' | 'single_source' | 'summary_only';

export function describeEvidenceTier(signals: DailyEventSignals): {
  tier: EvidenceTier;
  label: string;
  note: string;
} {
  if (signals.rssSummaryOnly) {
    return {
      tier: 'summary_only',
      label: '仅摘要',
      note: '全部成员只有 RSS 摘要：可参与排序，最高按「值得关注」展示',
    };
  }
  if (Math.max(1, signals.independentSources) < 2) {
    return {
      tier: 'single_source',
      label: '单一来源',
      note: '只有一家独立来源：保留展示，不进入「值得关注」及以上',
    };
  }
  return {
    tier: 'cross_source',
    label: `${signals.independentSources} 源交叉`,
    note: `${signals.independentSources} 个独立来源互相印证`,
  };
}

/**
 * 反向提示：告诉用户这条线索「还不能相信到什么程度」。
 * 与入选依据分开显示，避免把新鲜度误读为可信度。
 */
export function describeRankingCaveats(signals: DailyEventSignals): string[] {
  const caveats: string[] = [];
  if (signals.rssSummaryOnly) caveats.push('仅 RSS 摘要，正文与事实尚未提取');
  if (signals.independentSources < 2) {
    caveats.push(signals.independentSources <= 1 ? '单一来源，未交叉核验' : '独立来源不足');
  }
  if (signals.contradictionCount > 0) caveats.push(`${signals.contradictionCount} 条相反证据待解释`);
  return caveats;
}

import type { PredictionContract, EventOutcomeRecord } from '../types';
import { EVIDENCE_TIER_LABEL, tierFromLegacyGrade, type EvidenceTier } from '../shared/judgmentVocabulary';
import { FACT_MIN_LENGTH, FACT_SAME_THRESHOLD } from './eventCase';
import { MIN_CALIBRATION_SAMPLE } from './predictionCalibration';
import { buildCalibrationReport, type CalibrationReport } from './calibrationReport';
import { SHADOW_MIN_SAMPLE, type DecisionPointStats, type ShadowPoolStats } from './shadowPool';
import { POSTMORTEM_MIN_SAMPLE, type PostmortemStats } from './postmortem';

/**
 * 研究台账：把系统的口径、可检验假设与当前证据状态放在同一处。
 * 规则：数字只来自代码常量与真实数据；达不到门槛的假设如实标"样本不足"或"未采数"，
 * 不给出没有数据支撑的结论。
 */

export const CALIBER_VERSION = 'v2';
export const CALIBER_EFFECTIVE_AT = '2026-12-12';

export interface CaliberRow {
  item: string;
  rule: string;
  where: string;
}

export function caliberRows(): CaliberRow[] {
  return [
    { item: '结构化事实', rule: `只取 AI 一句话结论或七要素「发生了什么」，长度 ≥ ${FACT_MIN_LENGTH}；标题不计入`, where: '案卷 ①' },
    { item: '事实判等', rule: `两个事实相似度 ≥ ${FACT_SAME_THRESHOLD} 视为同一事实，否则判为新事实`, where: '案卷 ①②' },
    { item: '多源一致', rule: '同一事实被 2 个以上独立来源报道，才算多源确认', where: '案卷 ①' },
    {
      item: '证据强度',
      rule: '已逐字核验：引文逐字对上原文；多源印证：≥2 个独立来源且未逐字核对；单源：只有 1 个独立来源。相反证据另标，不参与定档',
      where: '案卷摘要 / 首页',
    },
    { item: '首屏排序', rule: '先按证据档位，无责任主体（规则拼装 / 来源未记录）一律靠后；同档内再按今日变化、报道量、相反说法', where: '今日全景 · 前五件事' },
    { item: '阶段判定', rule: '出现反转 / 仍在发酵 / 暂无新事实，由固定规则逐日判定', where: '案卷摘要' },
    { item: '变化三分类', rule: '新事实、相反证据、只多了报道；报道量本身不计为变化', where: '看变化' },
    {
      item: '竞争假说（ACH）',
      rule: '主张、相反说法、第三种可能并排列出；证据逐条判相容/矛盾/无关，结论取"被排除最少"的假说，不取"被支持最多"的',
      where: '案卷 ③',
    },
    { item: '校准纳入', rule: '服务端存证 + 完整性校验通过 + 复核确认 + 有结果证据，四项全满足才计入', where: '预测校准' },
    { item: '校准指标', rule: `Brier 与 Log Loss；按 20 个百分点分桶；桶样本 ≥ ${MIN_CALIBRATION_SAMPLE} 才报 ECE`, where: '预测校准' },
    { item: '置信区间', rule: '自助法 2000 次、95% 百分位（固定样本）；另报时间一致 95% 区间，边看边测仍保持覆盖', where: '预测校准' },
    { item: '比较门槛', rule: `纳入样本 ≥ ${MIN_CALIBRATION_SAMPLE} 条，才比较用户与模型谁更准`, where: '预测校准' },
  ];
}

export type HypothesisStatus = 'ready' | 'insufficient' | 'untracked';

export interface HypothesisEntry {
  id: 'H1' | 'H2' | 'H3' | 'H4' | 'H5' | 'H6';
  statement: string;
  gate: string;
  status: HypothesisStatus;
  detail: string;
}

export const STATUS_LABEL: Record<HypothesisStatus, string> = {
  ready: '可评估',
  insufficient: '样本不足',
  untracked: '未采数',
};

/** 每个证据强度组至少要有这么多条"确定结局"，才允许报证实率。 */
export const OUTCOME_GATE_PER_GROUP = 5;

/**
 * 结局分组的档位 = 共享词表的证据轴，不再是案卷自造的 strong/medium/weak。
 * 保留旧名导出，是为了让读到历史快照（口径 v1 的 strong/medium/weak）的地方
 * 还能归一：`normalizeOutcomeTier`。
 */
export type EvidenceGradeValue = EvidenceTier;

export const OUTCOME_TIER_ORDER: EvidenceTier[] = ['verified', 'corroborated', 'single-source'];

export function normalizeOutcomeTier(value?: string | null): EvidenceTier | null {
  return tierFromLegacyGrade(value);
}

/** 证实率的时间一致 95% 区间（与 Brier 用同一类 Hoeffding 界），随时查看仍有效。 */
export function sequentialRateInterval(
  successes: number,
  n: number,
  alpha = 0.05,
): { low: number; high: number } | null {
  if (n < 2) return null;
  const mean = successes / n;
  const radius = Math.sqrt(
    (Math.log(Math.log(2 * n)) + 0.72 * Math.log(10.4 / alpha)) / (2 * n)
  );
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  return { low: Math.round(clamp(mean - radius) * 100), high: Math.round(clamp(mean + radius) * 100) };
}

export interface OutcomeGroupStat {
  tier: EvidenceTier;
  label: string;
  labeled: number;
  confirmed: number;
  refuted: number;
  undetermined: number;
  determinate: number;
  /** 证实率（确定结局中 "被证实" 的比例）；未达门槛为 null。 */
  confirmRate: number | null;
  /** 证实率的时间一致区间（百分数）；未达门槛为 null。 */
  confirmRateCI: { low: number; high: number } | null;
  gateMet: boolean;
}

/** 分组名一律取共享词表，别处不得再写一份中文。 */
const TIER_LABEL: Record<EvidenceTier, string> = EVIDENCE_TIER_LABEL;

/** 按登记时的证据档位分组统计结局；事后口径的样本单列，不与关注时口径合并。 */
export function buildOutcomeStats(outcomes: EventOutcomeRecord[]): OutcomeGroupStat[] {
  return OUTCOME_TIER_ORDER.map((tier) => {
    // 历史快照（口径 v1）只有 grade: strong/medium/weak，没有 tier：归一后并入同一分组，
    // 归一不了的（脏值）不参与统计，而不是默认落到某一档。
    const rows = outcomes.filter(
      (item) => (item.tier ?? normalizeOutcomeTier((item as { grade?: string }).grade)) === tier
    );
    const confirmed = rows.filter((item) => item.verdict === 'confirmed').length;
    const refuted = rows.filter((item) => item.verdict === 'refuted').length;
    const undetermined = rows.filter((item) => item.verdict === 'undetermined').length;
    const determinate = confirmed + refuted;
    const gateMet = determinate >= OUTCOME_GATE_PER_GROUP;
    return {
      tier,
      label: TIER_LABEL[tier],
      labeled: rows.length,
      confirmed,
      refuted,
      undetermined,
      determinate,
      confirmRate: gateMet ? Math.round((confirmed / determinate) * 100) : null,
      confirmRateCI: gateMet ? sequentialRateInterval(confirmed, determinate) : null,
      gateMet,
    };
  });
}

/** H2 只使用"关注时就记下快照"的样本，避免登记结局时按当前报道补记产生的偏差。 */
export function prospectiveOutcomes(outcomes: EventOutcomeRecord[]): EventOutcomeRecord[] {
  return outcomes.filter((item) => item.snapshotTiming === 'follow');
}

export const RESEARCH_PROTOCOL = {
  version: 'v7',
  effectiveAt: '2026-12-12',
  question: '登记关注时所见的证据强度，能否预测这个事件之后被证实还是被推翻？',
  unit: '一个被关注的事件 + 两条独立盲判定。',
  outcome: '被证实：后续出现独立来源确认核心说法成立；被推翻：核心说法被否证或撤回；未有定论：窗口内没有确定结论。',
  window: '关注后 30 天内出现的结局才算；超过 30 天才落定的记为"未有定论"。',
  inclusion: [
    '事件在关注时存在至少一条结构化事实；',
    '证据强度快照产生于关注时刻（snapshotTiming = follow）；',
    '结局由两位复核人各自独立登记（互不可见对方的结论）；',
    '两人判定一致，或多数一致（分歧样本单独报告，不进入主分析）。',
  ],
  exclusion: [
    '关注前已知结局（回溯补登）的样本；',
    '登记时才发现快照的样本（单独统计，不进入主分析）；',
    '只有一条判定、或判定相互冲突的样本（单列计数，不报比例）。',
  ],
  primary:
    '主分析：已逐字核验组与单源组的证实率之差；只用关注时快照、且经两位复核人一致裁决的样本；每组 ≥ 5 条确定结局才报告比例，比例附时间一致 95% 区间。',
  secondary: '次要：多源印证组的证实率、按领域分层后的方向是否一致。',
  stopping: '不设提前停止；样本不足时只累计，不下结论。',
  bias: [
    '盲评只保证界面与接口层面看不到对方的结论，不保证两人真的独立；同一人录两次时盲评无效；',
    '只登记"有结论"的事件会扭曲样本——关注满 30 天的事件都要回填，未有定论也要登记；',
    '关注本身是抽样：用户偏向关注重要或争议事件；',
    '影子样本只覆盖用户实际看过的事件，仍不代表全语料；登记影子前看过什么信息无法审计；',
    '判错归因是本人自评：可能把错误顺手归给"运气"或外部环节，复盘者与当事人是同一人；',
    '赛季积分按胜负次数记：奖励的是持续出题与按时结算，不是更准；积分高不等于校准好，准确度只看 Brier 与区间。',
    'AAR 是自评：事后写"为什么"，容易把成功归给方法、把失败归给意外；它是个人学习记录，不进入主分析。',
    '30 天窗口是约定，不是自然边界。',
    'v7 换了分组轴，而语料里还没有这条轴的高端：库内 815 条证据的 verification 全是 paraphrase，逐字命中 0 条（2026-12-12 实测）。所以「已逐字核验组」在核验闸门产出命中引句之前必然空仓，H2 会长期停在未采数，这不是样本不足，是上游还没有可核对的引文。',
  ],
} as const;

export type ResearchProtocol = typeof RESEARCH_PROTOCOL;

/** 方案修订记录：改口径必须留痕，旧样本按当时版本单独展示。 */
export const RESEARCH_PROTOCOL_REVISIONS = [
  { version: 'v1', note: '首版：单人登记结局；主分析只取关注时快照。' },
  {
    version: 'v2',
    note: '2026-11-23 起：结局须两位复核人独立盲登记且一致（分歧单列），并全登记关注满 30 天的事件；v1 的单人记录改为单列展示、不进入主分析。',
  },
  {
    version: 'v3',
    note: '2026-11-23 起：新增影子组合——看过但没立约的事件也登记判断，随事件裁决结算，作为估计挑题选择偏差的对照样本；另设 72 小时决断点，到时必须立约、登记影子或明确放弃。主分析纳入条件不变。',
  },
  {
    version: 'v4',
    note: '2026-11-23 起：新增判错复盘——双人确认的错判契约要归因到判断链的具体环节（取数/取证/框架/赋值/口径/时点/结算/运气），一条契约写一次、不可修改；满 10 条复盘才报告环节分布。主分析纳入条件不变。',
  },
  {
    version: 'v5',
    note: '2026-11-23 起：新增赛季积分榜——契约按结算日归入自然季度，判对对手判错记 3 分、双方都判对记 1 分、其余 0 分（双方都判错记双负）；满 10 场才进榜；只作过程激励，不进入主分析，校准纳入条件不变。',
  },
  {
    version: 'v6',
    note: '2026-11-23 起：新增立约检查单与 AAR 复盘卡——立约前须通过起飞前检查单的五项硬性核对；已结算契约可做四问行动后复盘（预期落差、为什么、保持、改进），一条契约写一次。两者都是过程记录，不改变主分析纳入条件。',
  },
  {
    version: 'v7',
    note: '2026-12-12 起：证据分组改用共享证据轴（已逐字核验 / 多源印证 / 单源），删除案卷自造的 强/中/弱 判据。旧判据不看逐字核验、只看"来源数 + 官方文件 + 矛盾数"，实测与首页 A/B/C/D 在 6 组常见证据形态里 5 组互相打脸，同一事件可在案卷里是"最高档"、在首页里是"未逐字核对"。v1 口径的快照按 strong→多源印证、weak→单源 归一并入分组，归一不了的脏值不参与统计。本次改版时 event_outcome_reviews / shadow_judgments / prediction_contracts 均为 0 行，没有既有样本被追溯改档。',
  },
] as const;

/** 口径表修订留痕：与协议版本同性质，改判据必须留一行。 */
export const CALIBER_REVISIONS = [
  { version: 'v1', effectiveAt: '2026-11-22', note: '首版口径表。' },
  {
    version: 'v2',
    effectiveAt: '2026-12-12',
    note: '「证据强度」一行改判：由 强/中/弱（≥3 源 + 官方文件 + 0 矛盾）改为共享证据轴（逐字核验 > 多源印证 > 单源）；相反证据退出定档，只单独标注。',
  },
] as const;

/**
 * 假设状态由真实数据计算。H1、H3 所需的标注金标准与行为数据尚未采集，
 * 如实标记为未采数；H2 由结局登记累计；H4 由校准纳入样本累计。
 */
export function hypothesisEntries(
  report: CalibrationReport,
  outcomes: EventOutcomeRecord[] = [],
  shadow?: ShadowPoolStats,
  postmortem?: PostmortemStats,
): HypothesisEntry[] {
  const n = report.inclusion.included;
  const stats = buildOutcomeStats(prospectiveOutcomes(outcomes));
  const top = stats.find((item) => item.tier === 'verified');
  const bottom = stats.find((item) => item.tier === 'single-source');
  const h2Ready = Boolean(top?.gateMet && bottom?.gateMet);
  const prospective = prospectiveOutcomes(outcomes).length;

  return [
    {
      id: 'H1',
      statement: '结构化事实口径在"是否发生实质变化"上，比报道量计数更准',
      gate: '需要人工标注"是否实质变化"的金标准样本',
      status: 'untracked',
      detail: '未采数：当前没有逐事件的标注结果，无法计算与计数口径的对照。',
    },
    {
      id: 'H2',
      statement: `关注时「${EVIDENCE_TIER_LABEL.verified}」的事件，比「${EVIDENCE_TIER_LABEL['single-source']}」的事件之后更可能被后续报道证实`,
      gate: `每组 ≥ ${OUTCOME_GATE_PER_GROUP} 条确定结局（${EVIDENCE_TIER_LABEL.verified}组 ${top?.determinate ?? 0} / ${EVIDENCE_TIER_LABEL['single-source']}组 ${bottom?.determinate ?? 0}）；只计关注时快照、且两人一致裁决的样本`,
      status: h2Ready ? 'ready' : top?.labeled ? (prospective > 0 ? 'insufficient' : 'untracked') : 'untracked',
      detail: !top?.labeled
        ? `未采数：${EVIDENCE_TIER_LABEL.verified}组还没有任何登记快照。语料当前 0 条引文逐字命中（815 条证据全是转述），高端组只能等核验闸门产出命中引句。`
        : prospective > 0
          ? `已裁决 ${prospective} 条结局（两人一致），达到每组 ${OUTCOME_GATE_PER_GROUP} 条确定结局前只累计，不报证实率。`
          : '还没有经两人一致裁决的结局。在下方给已关注的事件登记判定；每条需两位复核人各自独立登记。',
    },
    {
      id: 'H3',
      statement: '使用案卷三问的人，做出的判断更容易通过质检并长期留存',
      gate: '需要判断流程的行为记录与质检结果',
      status: 'untracked',
      detail: '未采数：判断流程还没有记录质检通过与留存数据。',
    },
    {
      id: 'H4',
      statement: '前瞻结算样本足够后，用户预测的校准误差会随使用下降',
      gate: `需要 ≥ ${MIN_CALIBRATION_SAMPLE} 条满足纳入条件的前瞻结算记录`,
      status: n >= MIN_CALIBRATION_SAMPLE ? 'ready' : 'insufficient',
      detail:
        n >= MIN_CALIBRATION_SAMPLE
          ? `已纳入 ${n} 条，达到门槛，可在预测校准中查看区间与分桶。`
          : `已纳入 ${n} / ${MIN_CALIBRATION_SAMPLE} 条，达到门槛前不报告 ECE，也不比较用户与模型。`,
    },
    {
      id: 'H5',
      statement: '签了约的题（主样本）校准比没签约的题（影子样本）更乐观——挑题会带来选择偏差',
      gate: `影子样本 ≥ ${SHADOW_MIN_SAMPLE} 条确定结局（当前 ${shadow?.determinate ?? 0}）`,
      status:
        (shadow?.determinate ?? 0) >= SHADOW_MIN_SAMPLE
          ? 'ready'
          : (shadow?.determinate ?? 0) > 0
            ? 'insufficient'
            : 'untracked',
      detail:
        (shadow?.determinate ?? 0) > 0
          ? `影子样本已有 ${shadow?.determinate} 条确定结局，达到 ${SHADOW_MIN_SAMPLE} 条前只累计，不比较两个池子的校准差。`
          : '还没有影子样本：在案卷里对"看了但没立约"的事件登记影子判断，结局裁决后自动结算。',
    },
    {
      id: 'H6',
      statement: '判错更多出在取证与框架环节，而不是概率赋值——改进该给流程加检查，而不只是调概率',
      gate: `≥ ${POSTMORTEM_MIN_SAMPLE} 条错判契约完成环节归因（当前 ${postmortem?.attributed ?? 0}）`,
      status:
        (postmortem?.attributed ?? 0) >= POSTMORTEM_MIN_SAMPLE
          ? 'ready'
          : (postmortem?.attributed ?? 0) > 0
            ? 'insufficient'
            : 'untracked',
      detail:
        (postmortem?.attributed ?? 0) >= POSTMORTEM_MIN_SAMPLE
          ? `已复盘 ${postmortem?.attributed} 条，出现最多的环节是「${postmortem?.topStage?.label ?? '—'}」（${postmortem?.topStage?.count ?? 0} 次）；可避免 ${postmortem?.avoidable ?? 0} 条，纯运气 ${postmortem?.randomOnly ?? 0} 条。`
          : (postmortem?.attributed ?? 0) > 0
            ? `已复盘 ${postmortem?.attributed} / ${POSTMORTEM_MIN_SAMPLE} 条，达到门槛前只累计环节计数，不报分布。`
            : '还没有复盘记录：在判错的契约卡里选择"复盘这条"，把错误归到具体环节。',
    },
  ];
}

export interface InclusionFlowSummary {
  total: number;
  resolved: number;
  withServerLedger: number;
  integrityOk: number;
  confirmed: number;
  withOutcome: number;
  included: number;
}

export function inclusionSummary(report: CalibrationReport): InclusionFlowSummary {
  return report.inclusion;
}

/** 结局登记覆盖度：只登记有结论的事件会扭曲样本，所以逾期未登记也要报出来。 */
export interface OutcomeCoverage {
  followed: number;
  overdueUnregistered: number;
  adjudicated: number;
  disputed: number;
  awaitingSecond: number;
}

export interface MethodSnapshot {
  caliberVersion: string;
  effectiveAt: string;
  generatedAt: string;
  dataHash: string;
  sampleSize: number;
  inclusion: InclusionFlowSummary;
  caliber: CaliberRow[];
  hypotheses: HypothesisEntry[];
  protocol: ResearchProtocol;
  protocolRevisions: ReadonlyArray<{ version: string; note: string }>;
  outcomeStats: OutcomeGroupStat[];
  outcomeCoverage?: OutcomeCoverage;
  /** 影子组合与决断点：估计挑题带来的选择偏差、以及决定是否按时做出。 */
  shadowPool?: ShadowPoolStats;
  decisionPoint?: DecisionPointStats;
  /** 判错复盘：环节归因分布，用于决定改进落在哪一环。 */
  postmortem?: PostmortemStats;
  outcomes: EventOutcomeRecord[];
  limitations: string[];
}

/** 导出方法快照：口径、假设状态、纳入漏斗、结局数据、研究方案与局限，作为可复核的附件。 */
export function buildMethodSnapshot(
  contracts: PredictionContract[],
  outcomes: EventOutcomeRecord[] = [],
  excludeIds: Set<string> = new Set(),
  coverage?: OutcomeCoverage,
  shadow?: { shadowPool: ShadowPoolStats; decisionPoint: DecisionPointStats },
  postmortem?: PostmortemStats,
): MethodSnapshot {
  const report = buildCalibrationReport(contracts, excludeIds);
  return {
    caliberVersion: CALIBER_VERSION,
    effectiveAt: CALIBER_EFFECTIVE_AT,
    generatedAt: report.generatedAt,
    dataHash: report.dataHash,
    sampleSize: report.inclusion.included,
    inclusion: report.inclusion,
    caliber: caliberRows(),
    hypotheses: hypothesisEntries(report, outcomes, shadow?.shadowPool, postmortem),
    protocol: RESEARCH_PROTOCOL,
    protocolRevisions: RESEARCH_PROTOCOL_REVISIONS,
    outcomeStats: buildOutcomeStats(outcomes),
    ...(coverage ? { outcomeCoverage: coverage } : {}),
    ...(shadow ? { shadowPool: shadow.shadowPool, decisionPoint: shadow.decisionPoint } : {}),
    ...(postmortem ? { postmortem } : {}),
    outcomes,
    limitations: report.limitations,
  };
}

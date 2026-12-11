import type { PredictionContract } from '../types';
import {
  calibrationBuckets,
  collectCalibrationSample,
  forecastMetrics,
  monthlyCalibration,
  predictionOutcomes,
  type ForecastPoint,
  type MonthlyCalibrationRow,
} from './predictionCalibration';

export interface Interval {
  low: number;
  high: number;
}

export interface InclusionFlow {
  total: number;
  resolved: number;
  withServerLedger: number;
  integrityOk: number;
  confirmed: number;
  withOutcome: number;
  included: number;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** 固定种子的伪随机数：同一份数据每次得到同一置信区间，保证可复现。 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedFromPoints(points: ForecastPoint[]): number {
  let hash = 2166136261;
  points.forEach((point) => {
    const text = `${Math.round(point.probability * 1000)}:${point.outcome}`;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  });
  return hash >>> 0;
}

/**
 * 时间一致（anytime-valid）区间：Howard 等的时间一致 Hoeffding 界，适用于 [0,1] 有界的观测。
 * 边看边测也保持名义覆盖，代价是比固定样本区间宽；用于纠正"看到显著就停"的偏差。
 */
export function sequentialBrierInterval(points: ForecastPoint[], alpha = 0.05): Interval | null {
  const n = points.length;
  if (n < 2) return null;
  const mean =
    points.reduce((sum, point) => sum + (point.probability - point.outcome) ** 2, 0) / n;
  const radius = Math.sqrt(
    (Math.log(Math.log(2 * n)) + 0.72 * Math.log(10.4 / alpha)) / (2 * n)
  );
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  return { low: round3(clamp(mean - radius)), high: round3(clamp(mean + radius)) };
}

function brierOf(points: ForecastPoint[]): number {
  return points.reduce((sum, point) => sum + (point.probability - point.outcome) ** 2, 0) / points.length;
}

function logLossOf(points: ForecastPoint[]): number {
  const eps = 1e-6;
  return (
    -points.reduce((sum, point) => {
      const probability = Math.max(eps, Math.min(1 - eps, point.probability));
      return sum + point.outcome * Math.log(probability) + (1 - point.outcome) * Math.log(1 - probability);
    }, 0) / points.length
  );
}

/**
 * 自助法 95% 置信区间（百分位法），2000 次重抽样，种子由样本决定。
 * 只反映抽样波动，不解决选择偏差——这一点在局限中明说。
 */
export function bootstrapInterval(
  points: ForecastPoint[],
  metric: 'brier' | 'logLoss',
  iterations = 2000,
): Interval | null {
  if (points.length < 2) return null;
  const random = mulberry32(seedFromPoints(points));
  const statistic = metric === 'brier' ? brierOf : logLossOf;
  const values: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    const sample: ForecastPoint[] = [];
    for (let j = 0; j < points.length; j += 1) {
      sample.push(points[Math.floor(random() * points.length)]);
    }
    values.push(statistic(sample));
  }
  values.sort((left, right) => left - right);
  const at = (quantile: number) => values[Math.min(values.length - 1, Math.floor(quantile * values.length))];
  return { low: round3(at(0.025)), high: round3(at(0.975)) };
}

/** 纳入流程：从全部契约到最终入样，逐道门槛计数，供方法部分复核。 */
export function inclusionFlow(
  contracts: PredictionContract[],
  excludeIds: Set<string> = new Set(),
): InclusionFlow {
  const pool = contracts.filter((contract) => !excludeIds.has(contract.id));
  const resolved = pool.filter((contract) => contract.status !== 'pending');
  const serverLedger = resolved.filter((contract) => contract.ledger === 'server');
  const integrityOk = serverLedger.filter((contract) => contract.integrityValid === true);
  const confirmed = integrityOk.filter((contract) => contract.reviewStatus === 'confirmed');
  const withOutcome = confirmed.filter((contract) => predictionOutcomes(contract) !== null);
  return {
    total: pool.length,
    resolved: resolved.length,
    withServerLedger: serverLedger.length,
    integrityOk: integrityOk.length,
    confirmed: confirmed.length,
    withOutcome: withOutcome.length,
    included: withOutcome.length,
  };
}

export interface ReliabilityBin {
  label: string;
  predictedMean: number | null;
  observed: number | null;
  count: number;
}

export interface CalibrationReport {
  generatedAt: string;
  dataHash: string;
  sampleSize: number;
  inclusion: InclusionFlow;
  user: {
    brier: number | null;
    brierCI: Interval | null;
    /** 时间一致区间：随时查看仍保持 95% 覆盖。 */
    brierSequentialCI: Interval | null;
    logLoss: number | null;
    logLossCI: Interval | null;
  };
  ai: {
    brier: number | null;
    brierCI: Interval | null;
    brierSequentialCI: Interval | null;
    logLoss: number | null;
    logLossCI: Interval | null;
  };
  bins: { user: ReliabilityBin[]; ai: ReliabilityBin[] };
  months: MonthlyCalibrationRow[];
  limitations: string[];
}

const LIMITATIONS = [
  '样本自选择：用户决定对哪些事件下注，样本不代表全部语料，可能系统性偏向某些题材。',
  '只计入服务端存证、完整性校验通过且双人复核确认的记录；未复核样本被整体剔除，若其分布不同会引入偏差。',
  '结果判定依赖人工填写的实际结果与证据来源，判定错误会直接反映为评分偏差。',
  '模型概率是估计值，未做跨领域校准；同一系统在不同题材上的表现不应外推。',
  '不足 20 条样本不计算 ECE，也不比较用户与模型谁更准。',
  '置信区间只反映抽样波动，不修正选择偏差与判定误差。',
];

function reliabilityBins(points: ForecastPoint[], observedByBucket: Array<number | null>): ReliabilityBin[] {
  return Array.from({ length: 5 }, (_, index) => {
    const inBucket = points.filter((point) => Math.min(4, Math.floor(point.probability * 5)) === index);
    const predictedMean = inBucket.length
      ? Math.round((inBucket.reduce((sum, point) => sum + point.probability, 0) / inBucket.length) * 100)
      : null;
    return {
      label: `${index * 20}-${index * 20 + 20}%`,
      predictedMean,
      observed: observedByBucket[index],
      count: inBucket.length,
    };
  });
}

function hashContracts(contracts: PredictionContract[]): string {
  const text = contracts
    .map((contract) => `${contract.id}:${contract.status}:${contract.resolutionDate || ''}`)
    .sort()
    .join('|');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * 生成可导出的评估快照：样本量、纳入流程、指标与置信区间、可靠性分桶、月度表、局限。
 * 同一批数据每次导出的 dataHash 与区间一致。
 */
export function buildCalibrationReport(
  contracts: PredictionContract[],
  excludeIds: Set<string> = new Set(),
): CalibrationReport {
  const collected = collectCalibrationSample(contracts, excludeIds);
  const buckets = calibrationBuckets(collected.user, collected.ai);
  const userObserved = buckets.map((bucket) => bucket.userObserved);
  const aiObserved = buckets.map((bucket) => bucket.aiObserved);
  const userMetrics = forecastMetrics(collected.user);
  const aiMetrics = forecastMetrics(collected.ai);

  return {
    generatedAt: new Date().toISOString(),
    dataHash: hashContracts(contracts.filter((contract) => !excludeIds.has(contract.id))),
    sampleSize: collected.user.length,
    inclusion: inclusionFlow(contracts, excludeIds),
    user: {
      brier: userMetrics.brier,
      brierCI: bootstrapInterval(collected.user, 'brier'),
      brierSequentialCI: sequentialBrierInterval(collected.user),
      logLoss: userMetrics.logLoss,
      logLossCI: bootstrapInterval(collected.user, 'logLoss'),
    },
    ai: {
      brier: aiMetrics.brier,
      brierCI: bootstrapInterval(collected.ai, 'brier'),
      brierSequentialCI: sequentialBrierInterval(collected.ai),
      logLoss: aiMetrics.logLoss,
      logLossCI: bootstrapInterval(collected.ai, 'logLoss'),
    },
    bins: {
      user: reliabilityBins(collected.user, userObserved),
      ai: reliabilityBins(collected.ai, aiObserved),
    },
    months: monthlyCalibration(collected),
    limitations: LIMITATIONS,
  };
}

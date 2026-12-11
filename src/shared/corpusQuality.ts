/**
 * 语料质量体检 —— 双端唯一来源。
 *
 * 见微的差异化只有三条承诺：证据可核验、判断可复盘、信源不偏食。
 * 每条承诺对应一个可跟踪比值和一条阈值，服务端按此聚合、界面按此着色，
 * 阈值只在本模块定义（禁止在组件里复制一份，防双端漂移）。
 */

export interface CorpusQuality {
  available: boolean;
  reason?: string;
  articles: number;
  events: number;
  claims: number;
  evidence: number;
  /** 引文逐字核验通过的证据数 */
  quoteVerified: number;
  quoteUnverified: number;
  verifiedEvidenceShare: number | null;
  /** 由模型生成（非 deterministic 骨架）的主张数 */
  aiClaims: number;
  aiClaimShare: number | null;
  /** 平均每条主张挂了几条证据；≈1.0 说明只是「一句主张配一句背景」 */
  evidencePerClaim: number | null;
  /** 走完「预测 → 复盘」的判断条数 */
  loopClosedCount: number;
  openContracts: number;
  distinctSources: number;
  topSource: string | null;
  topSourceShare: number | null;
  /** 赫芬达尔指数：0–1，越高越被单一信源垄断 */
  sourceHhi: number | null;
  recentArticles7d: number;
  measuredAt: string;
}

export const QUALITY_THRESHOLDS = {
  /** 逐字核验通过的证据占比下限 */
  verifiedEvidenceShare: 0.5,
  /** 模型生成的主张占比下限（低于此说明语料仍以确定性骨架为主） */
  aiClaimShare: 0.3,
  /** 每条主张的平均证据数下限 */
  evidencePerClaim: 1.5,
  /** 单一信源的占比上限 */
  topSourceShare: 0.3,
} as const;

export type QualityVerdictKey = 'verification' | 'depth' | 'loop' | 'diversity';

export interface QualityVerdict {
  key: QualityVerdictKey;
  label: string;
  /** 该承诺是否已兑现；数据不足时保持 false，不伪装成合格 */
  ok: boolean;
  detail: string;
}

export function formatShare(value: number | null): string {
  return value === null ? '无数据' : `${(value * 100).toFixed(1)}%`;
}

export function qualityVerdicts(quality: CorpusQuality | null | undefined): QualityVerdict[] {
  if (!quality || !quality.available) {
    return [
      { key: 'verification', label: '证据可核验', ok: false, detail: quality?.reason || '尚未取得体检数据' },
      { key: 'depth', label: '分析非骨架', ok: false, detail: '尚未取得体检数据' },
      { key: 'loop', label: '判断被复盘', ok: false, detail: '尚未取得体检数据' },
      { key: 'diversity', label: '信源不偏食', ok: false, detail: '尚未取得体检数据' },
    ];
  }
  const t = QUALITY_THRESHOLDS;
  return [
    {
      key: 'verification',
      label: '证据可核验',
      ok: (quality.verifiedEvidenceShare ?? 0) >= t.verifiedEvidenceShare,
      detail: `逐字核验通过 ${formatShare(quality.verifiedEvidenceShare)}（目标 ≥${t.verifiedEvidenceShare * 100}%） · ${quality.quoteVerified}/${quality.evidence} 条`,
    },
    {
      key: 'depth',
      label: '分析非骨架',
      ok:
        (quality.aiClaimShare ?? 0) >= t.aiClaimShare &&
        (quality.evidencePerClaim ?? 0) >= t.evidencePerClaim,
      detail: `模型生成主张 ${formatShare(quality.aiClaimShare)}，平均每条主张 ${
        quality.evidencePerClaim === null ? '—' : quality.evidencePerClaim.toFixed(2)
      } 条证据（目标 ≥${t.evidencePerClaim}）`,
    },
    {
      key: 'loop',
      label: '判断被复盘',
      ok: quality.loopClosedCount > 0,
      detail: `已复盘 ${quality.loopClosedCount} 条 · 待复盘 ${quality.openContracts} 条`,
    },
    {
      key: 'diversity',
      label: '信源不偏食',
      ok: (quality.topSourceShare ?? 1) <= t.topSourceShare && quality.distinctSources >= 5,
      detail: `最大来源 ${quality.topSource || '—'} 占 ${formatShare(quality.topSourceShare)}（目标 ≤${t.topSourceShare * 100}%） · 共 ${quality.distinctSources} 个信源`,
    },
  ];
}

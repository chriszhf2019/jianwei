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
  /** 库内归档条目数（含已移出可见视图的历史条目） */
  articles: number;
  events: number;
  /**
   * 其中「暂无新进展」（state='dormant'）的事件数。
   * 2026-12-14 起活跃集不再等于"最近有报道"：掉出派生截断窗口的事件仍算在跟踪，
   * 只标静默。所以 `events` 必须和这个数一起读，否则面板会把"还挂着"说成"还在动"。
   */
  eventsDormant: number;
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
  /** 以下四项统计口径 = 近 windowDays 天（用户实际能看到的窗口） */
  windowDays: number;
  windowArticles: number;
  distinctSources: number;
  topSource: string | null;
  topSourceShare: number | null;
  /** 赫芬达尔指数：0–1，越高越被单一信源垄断（同为近 windowDays 天口径） */
  sourceHhi: number | null;
  /** 归档全库口径，仅作对照展示：存量清了多少，一眼能比出来 */
  archiveDistinctSources: number;
  archiveTopSource: string | null;
  archiveTopSourceShare: number | null;
  recentArticles7d: number;
  measuredAt: string;
}

/**
 * 信源配比按「近 N 天」统计，而不是按全库归档统计。
 *
 * 原因：库里留存的是历史归档，界面实际只服务近期窗口（pruneExternalCorpus 会把
 * 超龄外部条目移出可见视图，persistArticlesToDatabase 又刻意不删库内归档行）。
 * 用全库占比判偏食会给出一个纸面合格、首页仍然是单一来源刷屏的结论——
 * 2026-12-12 实测：全库最大来源 23.1%，近 7 天 55.4%，同一个面板自相矛盾。
 *
 * 为什么是 14 天而不是应用的可见上限 45 天（FEED_CLEANUP_MAX_AGE_DAYS）：
 * 窗口越宽，头部信源的历史积压越被长尾稀释，判定越容易通过。同一份库实测
 * 7 天 59.6% / 14 天 41.1% / 30 天 32.5% / 45 天 28.7%（均只按每源 400 条清理后），
 * 取 45 天等于「不改任何东西也算达标」，那是给指标放水。14 天大致是回访用户
 * 能刷到的内容跨度，且仍然要求真的删除，所以取它。
 */
export const QUALITY_WINDOW_DAYS = 14;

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
      detail: `近 ${quality.windowDays} 天 ${quality.windowArticles} 篇中，最大来源 ${
        quality.topSource || '—'
      } 占 ${formatShare(quality.topSourceShare)}（目标 ≤${t.topSourceShare * 100}%） · ${
        quality.distinctSources
      } 个信源 · 全库归档 ${formatShare(quality.archiveTopSourceShare)}`,
    },
  ];
}

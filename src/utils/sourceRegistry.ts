/**
 * 信源注册表与覆盖率（3.0 P1）。
 *
 * 原则与研究方法一致：页面上的每个数字都从行数据算出来，不写常量；
 * 没有真实采集记录时如实显示"未检查"，不按配置文件数量冒充覆盖率。
 * 本文件是纯函数，数据库读写留在 server/database/sources.ts。
 */

export const SOURCE_LAYER_LABELS: Record<number, string> = {
  1: '国际权威通讯社与媒体',
  2: '区域权威媒体',
  3: '政府、监管与国际组织',
  4: '行业与专业研究',
  5: '企业与商业一手',
  6: '开放网络与新兴信号',
};

export const SOURCE_LAYER_NUMBERS = [1, 2, 3, 4, 5, 6] as const;

/** 超过这个天数没有成功采集，视为"长期未成功"。 */
export const SOURCE_STALE_DAYS = 7;

/**
 * 采集频次分档（分钟）：按来源类型与层级给出"应该多久采一次"。
 * 这是监测节奏，不是新闻稿的发布节奏；只用来判断"这条来源是否失联"，
 * 不参与任何事实或时效判断。
 */
export function defaultCadenceMin(layer: number, sourceType: string): number {
  const type = String(sourceType || '');
  if (type === 'official') return 720;
  if (type === 'research') return 1440;
  if (type === 'company') return 360;
  if (type === 'community' || type === 'aggregator') return 120;
  if (type === 'wire') return 60;
  if (type === 'data') return 1440;
  switch (layer) {
    case 1:
      return 120;
    case 2:
      return 180;
    case 3:
      return 720;
    case 4:
      return 1440;
    case 5:
      return 360;
    default:
      return 180;
  }
}

/** 把分钟数说成人话，页面不显示裸数字。 */
export function cadenceLabel(minutes: number | null): string {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return '未定档';
  if (minutes < 60) return `每 ${Math.round(minutes)} 分钟`;
  if (minutes % 1440 === 0) return `每 ${minutes / 1440} 天`;
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `每 ${hours} 小时`;
  }
  return `每 ${(minutes / 60).toFixed(1)} 小时`;
}

export type CadenceStatus = 'on_schedule' | 'overdue' | 'unknown';

/**
 * 是否逾期：仅对"启用 + 已定档 + 有成功记录"的来源判断。
 * 容忍 3 倍采集间隔（采集失败会重试，网络抖动不该立刻报警）。
 */
export function cadenceStatus(
  row: Pick<SourceRegistryRow, 'enabled' | 'updateFrequencyMin' | 'lastSuccessAt'>,
  nowIso: string,
): CadenceStatus {
  if (!row.enabled || !row.updateFrequencyMin || !row.lastSuccessAt) return 'unknown';
  const success = Date.parse(row.lastSuccessAt);
  const now = Date.parse(nowIso);
  if (!Number.isFinite(success) || !Number.isFinite(now)) return 'unknown';
  const minutes = (now - success) / 60_000;
  return minutes > row.updateFrequencyMin * 3 ? 'overdue' : 'on_schedule';
}

export interface SourceRegistryRow {
  id: string;
  name: string;
  domain: string;
  layer: number;
  authority: string;
  country: string;
  region: string;
  language: string;
  sourceType: string;
  independenceGroup: string;
  accessMethod: string;
  url: string;
  licenseStatus: string;
  enabled: boolean;
  updateFrequencyMin: number | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
}

export type SourceHealth = 'ok' | 'stale' | 'failing' | 'never_checked';

export interface SourceCoverageBucket {
  key: string;
  count: number;
}

export interface SourceCoverage {
  totals: {
    registered: number;
    enabled: number;
    disabled: number;
    checked: number;
    neverChecked: number;
    stale: number;
    failing: number;
  };
  byLayer: Array<{ layer: number; label: string; count: number; enabled: number }>;
  byCountry: SourceCoverageBucket[];
  byLanguage: SourceCoverageBucket[];
  byType: SourceCoverageBucket[];
  byDomain: SourceCoverageBucket[];
  corpusTopSources: Array<{ name: string; count: number; registered: boolean }>;
}

const EMPTY_LABEL = '未标注';

function bucketize(
  rows: SourceRegistryRow[],
  pick: (row: SourceRegistryRow) => string,
): SourceCoverageBucket[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = String(pick(row) || '').trim() || EMPTY_LABEL;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((left, right) => right.count - left.count || left.key.localeCompare(right.key));
}

/** 单个来源的健康状态：只有真实采集记录才改变状态，否则"未检查"。 */
export function sourceHealth(row: Pick<SourceRegistryRow, 'lastSuccessAt' | 'lastFailureAt'>, nowIso: string): SourceHealth {
  const success = row.lastSuccessAt ? Date.parse(row.lastSuccessAt) : NaN;
  const failure = row.lastFailureAt ? Date.parse(row.lastFailureAt) : NaN;
  const hasSuccess = Number.isFinite(success);
  const hasFailure = Number.isFinite(failure);
  if (!hasSuccess && !hasFailure) return 'never_checked';
  // 最近一次是失败（或从未成功过）→ failing；否则看是否超过保鲜期。
  if (hasFailure && (!hasSuccess || failure >= success)) return 'failing';
  const now = Date.parse(nowIso);
  if (!Number.isFinite(now) || !hasSuccess) return 'never_checked';
  const ageDays = (now - success) / (24 * 60 * 60 * 1000);
  return ageDays > SOURCE_STALE_DAYS ? 'stale' : 'ok';
}

export interface CorpusSourceStat {
  name: string;
  count: number;
}

/**
 * 覆盖率汇总。输入只有行数据（注册表 + 语料来源名计数），输出全部可被 SQL 复算。
 * 停用来源计入 registered/disabled 与分布（它们是覆盖面的一部分），但单独计数。
 */
export function buildSourceCoverage(
  rows: SourceRegistryRow[],
  corpusTopSources: CorpusSourceStat[],
  nowIso: string,
): SourceCoverage {
  const enabled = rows.filter((row) => row.enabled);
  const health = rows.map((row) => sourceHealth(row, nowIso));
  const checked = health.filter((value) => value !== 'never_checked').length;
  const registeredNames = new Set(rows.map((row) => row.name.toLowerCase()));

  return {
    totals: {
      registered: rows.length,
      enabled: enabled.length,
      disabled: rows.length - enabled.length,
      checked,
      neverChecked: rows.length - checked,
      stale: health.filter((value) => value === 'stale').length,
      failing: health.filter((value) => value === 'failing').length,
    },
    byLayer: SOURCE_LAYER_NUMBERS.map((layer) => {
      const layerRows = rows.filter((row) => row.layer === layer);
      return {
        layer,
        label: SOURCE_LAYER_LABELS[layer],
        count: layerRows.length,
        enabled: layerRows.filter((row) => row.enabled).length,
      };
    }),
    byCountry: bucketize(rows, (row) => row.country),
    byLanguage: bucketize(rows, (row) => row.language),
    byType: bucketize(rows, (row) => row.sourceType),
    byDomain: bucketize(rows, (row) => row.domain),
    corpusTopSources: corpusTopSources.slice(0, 30).map((item) => ({
      name: item.name,
      count: item.count,
      registered: registeredNames.has(item.name.toLowerCase()),
    })),
  };
}

export interface SourceConcentrationShare {
  name: string;
  count: number;
  share: number;
}

export interface SourceConcentration {
  /** 语料总篇数（含来源名为空的文章）。 */
  totalArticles: number;
  /** 来源名非空的篇数；份额以 totalArticles 为分母，所以份额之和 ≤ 1。 */
  namedArticles: number;
  distinctSources: number;
  top1: SourceConcentrationShare | null;
  top5Share: number;
  /** 赫芬达尔指数（0–1），越接近 1 越依赖单一来源。 */
  hhi: number;
  /** 单一来源占比 ≥ 40% 的来源：单源依赖风险。 */
  dominant: SourceConcentrationShare[];
}

/**
 * 单源依赖度：只取决于语料里真实的来源计数。
 * 10 家媒体转载同一通讯社时，这不解决独立性问题（那由 independenceGroup 负责），
 * 但能先暴露"语料是不是被一两家喂大的"。
 */
export function buildSourceConcentration(
  stats: CorpusSourceStat[],
  totalArticles: number,
): SourceConcentration {
  const total = Math.max(0, Math.round(totalArticles));
  const named = stats.reduce((sum, item) => sum + Math.max(0, item.count), 0);
  const sorted = [...stats]
    .filter((item) => item.count > 0)
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
  const shareOf = (count: number): number =>
    total > 0 ? Math.round((count / total) * 1000) / 1000 : 0;
  const shares = sorted.map((item) => ({
    name: item.name,
    count: item.count,
    share: shareOf(item.count),
  }));
  const top5 = shares.slice(0, 5).reduce((sum, item) => sum + item.share, 0);
  const hhi = shares.reduce((sum, item) => sum + item.share * item.share, 0);
  return {
    totalArticles: total,
    namedArticles: named,
    distinctSources: shares.length,
    top1: shares[0] || null,
    top5Share: Math.round(top5 * 1000) / 1000,
    hhi: Math.round(hhi * 1000) / 1000,
    dominant: shares.filter((item) => item.share >= 0.4),
  };
}

/** 六层 + 国家/语言里明显空缺的格子，给管理员补源用（只报空，不编数）。 */
export function coverageGaps(coverage: SourceCoverage): string[] {
  const gaps: string[] = [];
  for (const bucket of coverage.byLayer) {
    if (bucket.count === 0) gaps.push(`第 ${bucket.layer} 层（${bucket.label}）没有来源`);
  }
  if (!coverage.byCountry.some((item) => item.key === '中国')) gaps.push('没有中国来源');
  if (!coverage.byCountry.some((item) => item.key === '美国')) gaps.push('没有美国来源');
  if (!coverage.byLanguage.some((item) => item.key === 'zh')) gaps.push('没有中文来源');
  return gaps;
}

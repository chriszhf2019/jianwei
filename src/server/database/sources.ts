import crypto from "node:crypto";
import { openDatabase } from "./connection";
import { NO_PERSIST } from "../settings";
import { feedUrls } from "../settings";
import {
  SOURCE_CATALOG,
  SOURCE_REGISTRY_META,
  fallbackRegistryMeta,
} from "../../data/sourceCatalog";
import {
  buildSourceConcentration,
  buildSourceCoverage,
  coverageGaps,
  defaultCadenceMin,
  type CorpusSourceStat,
  type SourceConcentration,
  type SourceCoverage,
  type SourceRegistryRow,
} from "../../utils/sourceRegistry";

/**
 * 信源注册表（3.0 P1）。
 *
 * sources 表是新增表：不改 articles / source_checks，也不改变现有采集行为。
 * 播种是幂等的；每次播种只同步 enabled 与名称/地址，保留人工改过的许可与分组字段。
 * 健康状态只认真实采集回填的 last_success_at / last_failure_at，
 * 未回填时显示"未检查"——不拿"配置了多少条"冒充"覆盖了多少"。
 */

export interface SeedResult {
  inserted: number;
  total: number;
  enabledUpdated: number;
  skipped: boolean;
}

function feedId(url: string): string {
  return `feed_${crypto.createHash("sha1").update(url).digest("hex").slice(0, 10)}`;
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url.slice(0, 60);
  }
}

export function ensureSourcesSeeded(): SeedResult {
  if (NO_PERSIST) return { inserted: 0, total: 0, enabledUpdated: 0, skipped: true };

  const feeds = feedUrls();
  const feedSet = new Set(feeds);
  const now = new Date().toISOString();
  const db = openDatabase();
  try {
    const insert = db.prepare(
      `INSERT OR IGNORE INTO sources (
        id, name, domain, layer, authority, country, region, language, source_type,
        independence_group, access_method, url, license_status, enabled,
        update_frequency_min, payload, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const setEnabled = db.prepare(
      `UPDATE sources SET enabled = ?, updated_at = ? WHERE id = ? AND enabled <> ?`
    );
    // 频次只补空：人工改过的采集间隔不会被播种覆盖。
    const setCadence = db.prepare(
      `UPDATE sources SET update_frequency_min = ?, updated_at = ? WHERE id = ? AND update_frequency_min IS NULL`
    );

    let inserted = 0;
    let enabledUpdated = 0;

    const seedOne = (input: {
      id: string;
      name: string;
      domain: string;
      layer: number;
      authority: string;
      country: string;
      region: string;
      language: string;
      sourceType: string;
      accessMethod: string;
      url: string;
      enabled: boolean;
    }) => {
      const independenceGroup = `${input.sourceType}:${input.id}`;
      const cadence = defaultCadenceMin(input.layer, input.sourceType);
      const result = insert.run(
        input.id,
        input.name,
        input.domain,
        input.layer,
        input.authority,
        input.country,
        input.region,
        input.language,
        input.sourceType,
        independenceGroup,
        input.accessMethod,
        input.url,
        "public",
        input.enabled ? 1 : 0,
        cadence,
        JSON.stringify({ seededFrom: "source_catalog" }),
        now,
        now,
      );
      if (Number(result.changes) > 0) inserted += 1;
      const update = setEnabled.run(input.enabled ? 1 : 0, now, input.id, input.enabled ? 1 : 0);
      if (Number(update.changes) > 0) enabledUpdated += 1;
      setCadence.run(cadence, now, input.id);
    };

    for (const item of SOURCE_CATALOG) {
      const meta = SOURCE_REGISTRY_META[item.id];
      const fallback = fallbackRegistryMeta(item.authority);
      seedOne({
        id: item.id,
        name: item.name,
        domain: item.domain,
        layer: meta?.layer ?? fallback.layer,
        authority: item.authority,
        country: meta?.country ?? "",
        region: meta?.region ?? "",
        language: meta?.language ?? "",
        sourceType: meta?.sourceType ?? fallback.sourceType,
        accessMethod: "rss",
        url: item.url,
        enabled: feedSet.has(item.url),
      });
    }

    const catalogUrls = new Set(SOURCE_CATALOG.map((item) => item.url));
    for (const url of feeds) {
      if (catalogUrls.has(url)) continue;
      const id = feedId(url);
      seedOne({
        id,
        name: hostnameOf(url),
        domain: "未分类",
        layer: 2,
        authority: "professional",
        country: "",
        region: "",
        language: "",
        sourceType: "media",
        accessMethod: "rss",
        url,
        enabled: true,
      });
    }

    const total = Number(
      (db.prepare(`SELECT COUNT(*) AS n FROM sources`).get() as any)?.n || 0
    );
    return { inserted, total, enabledUpdated, skipped: false };
  } finally {
    db.close();
  }
}

/**
 * 把一次采集的逐源结果回填到注册表：成功写 last_success_at，失败写 last_failure_at。
 * 只按 URL 精确匹配；注册表里没有的 URL 不会凭空新增（先播种再采集）。
 */
export function recordSourceRunResults(
  results: Array<{ url: string; ok: boolean }>,
): { updated: number } {
  if (NO_PERSIST || results.length === 0) return { updated: 0 };
  ensureSourcesSeeded();
  const now = new Date().toISOString();
  const db = openDatabase();
  try {
    const okStmt = db.prepare(
      `UPDATE sources SET last_success_at = ?, updated_at = ? WHERE url = ?`
    );
    const failStmt = db.prepare(
      `UPDATE sources SET last_failure_at = ?, updated_at = ? WHERE url = ?`
    );
    let updated = 0;
    for (const item of results) {
      const stmt = item.ok ? okStmt : failStmt;
      const result = stmt.run(now, now, item.url);
      updated += Number(result.changes || 0);
    }
    return { updated };
  } finally {
    db.close();
  }
}

export function listSourceRows(): SourceRegistryRow[] {
  const db = openDatabase();
  try {
    const rows = db.prepare(
      `SELECT id, name, domain, layer, authority, country, region, language,
              source_type, independence_group, access_method, url, license_status,
              enabled, update_frequency_min, last_success_at, last_failure_at
       FROM sources
       ORDER BY layer ASC, enabled DESC, name ASC`
    ).all() as any[];
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      domain: String(row.domain || ""),
      layer: Number(row.layer || 2),
      authority: String(row.authority || ""),
      country: String(row.country || ""),
      region: String(row.region || ""),
      language: String(row.language || ""),
      sourceType: String(row.source_type || ""),
      independenceGroup: String(row.independence_group || ""),
      accessMethod: String(row.access_method || "rss"),
      url: String(row.url || ""),
      licenseStatus: String(row.license_status || "public"),
      enabled: Number(row.enabled) === 1,
      updateFrequencyMin:
        row.update_frequency_min === null || row.update_frequency_min === undefined
          ? null
          : Number(row.update_frequency_min),
      lastSuccessAt: row.last_success_at ? String(row.last_success_at) : null,
      lastFailureAt: row.last_failure_at ? String(row.last_failure_at) : null,
    }));
  } finally {
    db.close();
  }
}

/** 语料里实际出现过的来源名与篇数：用来对照"注册了的"与"真的采到的"。 */
export function corpusSourceStats(limit = 500): CorpusSourceStat[] {
  const db = openDatabase();
  try {
    const rows = db.prepare(
      `SELECT source_name AS name, COUNT(*) AS count
       FROM articles
       WHERE source_name <> ''
       GROUP BY source_name
       ORDER BY count DESC
       LIMIT ?`
    ).all(limit) as any[];
    return rows.map((row) => ({ name: String(row.name), count: Number(row.count || 0) }));
  } finally {
    db.close();
  }
}

function corpusArticleTotal(): number {
  const db = openDatabase();
  try {
    return Number((db.prepare(`SELECT COUNT(*) AS n FROM articles`).get() as any)?.n || 0);
  } finally {
    db.close();
  }
}

/** 快照的日期键按北京时间算，和页面显示一致。 */
export function coverageDayKey(nowIso: string): string {
  const date = new Date(nowIso);
  if (!Number.isFinite(date.getTime())) return nowIso.slice(0, 10);
  const formatted = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  return formatted;
}

/**
 * 写入/更新当天的覆盖快照（幂等）。观察期与验收都读这张表，
 * 历史行只由当天真实数据生成，不能事后编造。
 */
export function writeCoverageSnapshot(
  nowIso = new Date().toISOString(),
): { day: string; written: boolean } {
  const day = coverageDayKey(nowIso);
  if (NO_PERSIST) return { day, written: false };
  ensureSourcesSeeded();
  const coverage = buildSourceCoverage(listSourceRows(), corpusSourceStats(30), nowIso);
  const stats = corpusSourceStats(500);
  const concentration = buildSourceConcentration(stats, corpusArticleTotal());
  const okCount = coverage.totals.checked - coverage.totals.stale - coverage.totals.failing;
  const db = openDatabase();
  try {
    db.prepare(
      `INSERT INTO source_coverage_daily (
        day, registered, enabled, checked, ok, stale, failing, never_checked,
        corpus_sources, articles_total, top1_share, hhi, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(day) DO UPDATE SET
        registered = excluded.registered,
        enabled = excluded.enabled,
        checked = excluded.checked,
        ok = excluded.ok,
        stale = excluded.stale,
        failing = excluded.failing,
        never_checked = excluded.never_checked,
        corpus_sources = excluded.corpus_sources,
        articles_total = excluded.articles_total,
        top1_share = excluded.top1_share,
        hhi = excluded.hhi,
        updated_at = excluded.updated_at`
    ).run(
      day,
      coverage.totals.registered,
      coverage.totals.enabled,
      coverage.totals.checked,
      Math.max(0, okCount),
      coverage.totals.stale,
      coverage.totals.failing,
      coverage.totals.neverChecked,
      concentration.distinctSources,
      concentration.totalArticles,
      concentration.top1 ? concentration.top1.share : 0,
      concentration.hhi,
      nowIso,
    );
    return { day, written: true };
  } finally {
    db.close();
  }
}

export interface CoverageDailyRow {
  day: string;
  registered: number;
  enabled: number;
  checked: number;
  ok: number;
  stale: number;
  failing: number;
  neverChecked: number;
  corpusSources: number;
  articlesTotal: number;
  top1Share: number;
  hhi: number;
}

export function listCoverageHistory(days = 14): CoverageDailyRow[] {
  if (NO_PERSIST) return [];
  const db = openDatabase();
  try {
    const rows = db.prepare(
      `SELECT day, registered, enabled, checked, ok, stale, failing, never_checked,
              corpus_sources, articles_total, top1_share, hhi
       FROM source_coverage_daily
       ORDER BY day DESC
       LIMIT ?`
    ).all(Math.max(1, Math.min(120, days))) as any[];
    return rows.map((row) => ({
      day: String(row.day),
      registered: Number(row.registered || 0),
      enabled: Number(row.enabled || 0),
      checked: Number(row.checked || 0),
      ok: Number(row.ok || 0),
      stale: Number(row.stale || 0),
      failing: Number(row.failing || 0),
      neverChecked: Number(row.never_checked || 0),
      corpusSources: Number(row.corpus_sources || 0),
      articlesTotal: Number(row.articles_total || 0),
      top1Share: Number(row.top1_share || 0),
      hhi: Number(row.hhi || 0),
    }));
  } finally {
    db.close();
  }
}

export interface SourceRegistryPayload {
  coverage: SourceCoverage;
  concentration: SourceConcentration;
  history: CoverageDailyRow[];
  gaps: string[];
  seeded: SeedResult;
}

export function sourceRegistryPayload(nowIso = new Date().toISOString()): SourceRegistryPayload {
  if (NO_PERSIST) {
    return {
      coverage: buildSourceCoverage([], [], nowIso),
      concentration: buildSourceConcentration([], 0),
      history: [],
      gaps: [],
      seeded: { inserted: 0, total: 0, enabledUpdated: 0, skipped: true },
    };
  }
  const seeded = ensureSourcesSeeded();
  const stats = corpusSourceStats(500);
  const coverage = buildSourceCoverage(listSourceRows(), stats.slice(0, 30), nowIso);
  const concentration = buildSourceConcentration(stats, corpusArticleTotal());
  return {
    coverage,
    concentration,
    history: listCoverageHistory(14),
    gaps: coverageGaps(coverage),
    seeded,
  };
}

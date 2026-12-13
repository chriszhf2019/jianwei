import { NO_PERSIST } from "../settings";
import type { CorpusQuality } from "../../shared/corpusQuality";
import { QUALITY_WINDOW_DAYS } from "../../shared/corpusQuality";
import { openDatabase } from "./connection";

/**
 * 语料质量体检的服务端聚合（只读，不写库）。
 * 比值含义与阈值见 src/shared/corpusQuality.ts —— 判定逻辑不在这里重复。
 */

const EMPTY: Omit<CorpusQuality, "available" | "reason" | "measuredAt"> = {
  articles: 0,
  events: 0,
  eventsDormant: 0,
  claims: 0,
  evidence: 0,
  quoteVerified: 0,
  quoteUnverified: 0,
  verifiedEvidenceShare: null,
  aiClaims: 0,
  aiClaimShare: null,
  evidencePerClaim: null,
  loopClosedCount: 0,
  openContracts: 0,
  windowDays: QUALITY_WINDOW_DAYS,
  windowArticles: 0,
  distinctSources: 0,
  topSource: null,
  topSourceShare: null,
  sourceHhi: null,
  archiveDistinctSources: 0,
  archiveTopSource: null,
  archiveTopSourceShare: null,
  recentArticles7d: 0,
};

function count(db: any, sql: string): number {
  return Number((db.prepare(sql).get() as any)?.count || 0);
}

interface SourceStats {
  articles: number;
  distinctSources: number;
  topSource: string | null;
  topSourceShare: number | null;
  sourceHhi: number | null;
}

/**
 * 按信源聚合。sort_time 存的是毫秒，所以 cutoff 要 ×1000；
 * windowDays 传 null 即全库归档口径。
 */
function sourceStats(db: any, windowDays: number | null): SourceStats {
  const where =
    windowDays === null
      ? "WHERE source_name != ''"
      : `WHERE source_name != '' AND sort_time >= CAST(strftime('%s', 'now', '-${windowDays} day') AS INTEGER) * 1000`;
  const rows = db
    .prepare(`SELECT source_name AS name, COUNT(*) AS n FROM articles ${where} GROUP BY source_name ORDER BY n DESC`)
    .all() as Array<{ name: string; n: number }>;
  const total = rows.reduce((sum, row) => sum + Number(row.n), 0);
  if (total === 0) {
    return { articles: 0, distinctSources: 0, topSource: null, topSourceShare: null, sourceHhi: null };
  }
  return {
    articles: total,
    distinctSources: rows.length,
    topSource: rows[0]?.name || null,
    topSourceShare: Number(rows[0]?.n || 0) / total,
    sourceHhi: rows.reduce((sum, row) => {
      const share = Number(row.n) / total;
      return sum + share * share;
    }, 0),
  };
}

export function readCorpusQuality(): CorpusQuality {
  const measuredAt = new Date().toISOString();
  if (NO_PERSIST) {
    return { available: false, reason: "persistence_disabled", measuredAt, ...EMPTY };
  }
  let db: any;
  try {
    db = openDatabase();
  } catch (error: any) {
    return {
      available: false,
      reason: `db_unavailable:${error?.message || error}`,
      measuredAt,
      ...EMPTY,
    };
  }

  try {
    const articles = count(db, "SELECT COUNT(*) AS count FROM articles");
    // events / claims / evidence 的退役是软删除（persistCorpusEvents 置 active=0，保留墓碑行）。
    // 不按 active=1 过滤会把已退役的行算进存量：2026-12-12 生产实测退役后
    // 表里 4088 事件 / 4136 主张，活跃只有 546 / 547 —— 面板会虚高约 7 倍，
    // 连带把「每条主张几条证据」也算错（0.21 而真实是 1.00）。
    const events = count(db, "SELECT COUNT(*) AS count FROM events WHERE active = 1");
    const eventsDormant = count(
      db,
      "SELECT COUNT(*) AS count FROM events WHERE active = 1 AND state = 'dormant'"
    );
    const claims = count(db, "SELECT COUNT(*) AS count FROM claims WHERE active = 1");
    const evidence = count(db, "SELECT COUNT(*) AS count FROM evidence WHERE active = 1");
    const quoteVerified = count(
      db,
      "SELECT COUNT(*) AS count FROM evidence WHERE active = 1 AND verification = 'quote_verified'"
    );
    const aiClaims = count(
      db,
      "SELECT COUNT(*) AS count FROM claims WHERE active = 1 AND generated_by IS NOT NULL AND generated_by != 'deterministic'"
    );
    const openContracts = count(
      db,
      "SELECT COUNT(*) AS count FROM prediction_contracts WHERE status = 'pending'"
    );
    const reviewedContracts = count(
      db,
      "SELECT COUNT(*) AS count FROM prediction_contracts WHERE status != 'pending'"
    );
    const outcomeReviews = count(db, "SELECT COUNT(*) AS count FROM event_outcome_reviews");
    const aars = count(db, "SELECT COUNT(*) AS count FROM after_action_reviews");
    const recentArticles7d = count(
      db,
      // updated_at 存的是 ISO 文本，必须先 datetime() 再比较：
      // 直接和 strftime('%s',…) 的毫秒数比会退化成字符串序，把全表都算进来。
      "SELECT COUNT(*) AS count FROM articles WHERE datetime(updated_at) >= datetime('now','-7 day')"
    );

    // 偏食看近期窗口（界面实际服务的范围），同时留一份全库归档口径作对照。
    const windowed = sourceStats(db, QUALITY_WINDOW_DAYS);
    const archived = sourceStats(db, null);

    const share = (numerator: number, denominator: number) =>
      denominator > 0 ? numerator / denominator : null;

    return {
      available: true,
      articles,
      events,
      eventsDormant,
      claims,
      evidence,
      quoteVerified,
      quoteUnverified: evidence - quoteVerified,
      verifiedEvidenceShare: share(quoteVerified, evidence),
      aiClaims,
      aiClaimShare: share(aiClaims, claims),
      evidencePerClaim: claims > 0 ? evidence / claims : null,
      loopClosedCount: reviewedContracts + outcomeReviews + aars,
      openContracts,
      windowDays: QUALITY_WINDOW_DAYS,
      windowArticles: windowed.articles,
      distinctSources: windowed.distinctSources,
      topSource: windowed.topSource,
      topSourceShare: windowed.topSourceShare,
      sourceHhi: windowed.sourceHhi,
      archiveDistinctSources: archived.distinctSources,
      archiveTopSource: archived.topSource,
      archiveTopSourceShare: archived.topSourceShare,
      recentArticles7d,
      measuredAt,
    };
  } catch (error: any) {
    return {
      available: false,
      reason: `query_failed:${error?.message || error}`,
      measuredAt,
      ...EMPTY,
    };
  }
}

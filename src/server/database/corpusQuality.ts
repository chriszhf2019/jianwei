import { NO_PERSIST } from "../settings";
import type { CorpusQuality } from "../../shared/corpusQuality";
import { openDatabase } from "./connection";

/**
 * 语料质量体检的服务端聚合（只读，不写库）。
 * 比值含义与阈值见 src/shared/corpusQuality.ts —— 判定逻辑不在这里重复。
 */

const EMPTY: Omit<CorpusQuality, "available" | "reason" | "measuredAt"> = {
  articles: 0,
  events: 0,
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
  distinctSources: 0,
  topSource: null,
  topSourceShare: null,
  sourceHhi: null,
  recentArticles7d: 0,
};

function count(db: any, sql: string): number {
  return Number((db.prepare(sql).get() as any)?.count || 0);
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
    const events = count(db, "SELECT COUNT(*) AS count FROM events");
    const claims = count(db, "SELECT COUNT(*) AS count FROM claims");
    const evidence = count(db, "SELECT COUNT(*) AS count FROM evidence");
    const quoteVerified = count(
      db,
      "SELECT COUNT(*) AS count FROM evidence WHERE verification = 'quote_verified'"
    );
    const aiClaims = count(
      db,
      "SELECT COUNT(*) AS count FROM claims WHERE generated_by IS NOT NULL AND generated_by != 'deterministic'"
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

    const bySource = db
      .prepare(
        "SELECT source_name AS name, COUNT(*) AS n FROM articles WHERE source_name != '' GROUP BY source_name ORDER BY n DESC"
      )
      .all() as Array<{ name: string; n: number }>;
    const distinctSources = bySource.length;
    const topSource = bySource[0]?.name || null;
    const topSourceShare = articles > 0 && bySource[0] ? Number(bySource[0].n) / articles : null;
    const sourceHhi =
      articles > 0
        ? bySource.reduce((sum, row) => {
            const share = Number(row.n) / articles;
            return sum + share * share;
          }, 0)
        : null;

    const share = (numerator: number, denominator: number) =>
      denominator > 0 ? numerator / denominator : null;

    return {
      available: true,
      articles,
      events,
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
      distinctSources,
      topSource,
      topSourceShare,
      sourceHhi,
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

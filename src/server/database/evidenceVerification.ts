import { openDatabase } from "./connection";
import {
  verifyEvidenceRows,
  type VerificationOutcome,
  type VerificationRow,
} from "../quoteVerification";

/**
 * 证据引文的逐字核验落库（3.0 验收 5.2.2 / A-EVD）。
 *
 * - selectEvidenceForVerification：挑出还不是最终核验状态的证据（默认 linked/unverified）；
 *   最近 3 天内判定为 blocked 的行不重复抓取，避免每次采集都打同一批反爬站点。
 * - saveEvidenceVerification：只更新核验字段（verification / matched_offset / content_hash / note），
 *   不改写 quote、主张或 verdict。
 * - verifyPendingEvidence：定时采集后的有界后台核验（默认 120 条），
 *   让新产生的 linked 证据自动进入核验，而不是只靠事后脚本。
 */

export interface PendingEvidenceStats {
  requested: number;
  urls: number;
  quote_verified: number;
  quote_not_found: number;
  quote_too_short: number;
  blocked: number;
  updated: number;
  durationMs: number;
}

export function selectEvidenceForVerification(options: {
  limit: number;
  eventId?: string;
  statuses?: string[];
  includeBlockedWithinDays?: number;
}): VerificationRow[] {
  const db = openDatabase();
  const statuses = options.statuses?.length ? options.statuses : ["linked", "unverified"];
  const params: any[] = [...statuses];
  const where = [
    "active = 1",
    "quote IS NOT NULL",
    "length(trim(quote)) > 0",
    "source_url LIKE 'http%'",
  ];
  const base = `verification IN (${statuses.map(() => "?").join(",")})`;
  // 之前判定为 blocked（反爬/超时）的行不在每次采集时重复抓取；
  // 只有超过重试窗口才重新尝试，避免每 6 小时打同一批站点。
  if (options.includeBlockedWithinDays != null) {
    const retryDays = Math.max(0, options.includeBlockedWithinDays);
    where.push(
      `(${base} OR (verification = 'blocked' AND (julianday(updated_at) IS NULL OR julianday(updated_at) < julianday('now', '-${retryDays} days'))))`
    );
  } else {
    where.push(base);
  }
  if (options.eventId) {
    where.push("event_id = ?");
    params.push(options.eventId);
  }
  params.push(Math.max(1, Math.floor(options.limit)));
  try {
    return db
      .prepare(
        `SELECT id, event_id, source_url, quote, article_id
         FROM evidence
         WHERE ${where.join(" AND ")}
         ORDER BY event_id ASC, id ASC
         LIMIT ?`
      )
      .all(...params) as unknown as VerificationRow[];
  } finally {
    db.close();
  }
}

export function saveEvidenceVerification(outcomes: VerificationOutcome[]): number {
  if (outcomes.length === 0) return 0;
  const db = openDatabase();
  try {
    const update = db.prepare(
      `UPDATE evidence
       SET verification = ?, matched_offset = ?, content_hash = ?, note = ?, updated_at = ?
       WHERE id = ?`
    );
    const at = new Date().toISOString();
    let updated = 0;
    db.exec("BEGIN");
    try {
      for (const outcome of outcomes) {
        const changed = update.run(
          outcome.status,
          outcome.offset,
          outcome.contentHash,
          outcome.note,
          at,
          outcome.id
        );
        updated += Number(changed.changes || 0);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return updated;
  } finally {
    db.close();
  }
}

export async function verifyPendingEvidence(options: {
  limit?: number;
  concurrency?: number;
  eventId?: string;
  statuses?: string[];
  includeBlockedWithinDays?: number;
} = {}): Promise<PendingEvidenceStats> {
  const started = Date.now();
  const rows = selectEvidenceForVerification({
    limit: options.limit ?? 120,
    eventId: options.eventId,
    statuses: options.statuses,
    includeBlockedWithinDays: options.includeBlockedWithinDays,
  });
  if (rows.length === 0) {
    return {
      requested: 0,
      urls: 0,
      quote_verified: 0,
      quote_not_found: 0,
      quote_too_short: 0,
      blocked: 0,
      updated: 0,
      durationMs: Date.now() - started,
    };
  }
  let updated = 0;
  const { summary } = await verifyEvidenceRows(rows, {
    concurrency: options.concurrency ?? 4,
    onBatch: (outcomes) => {
      updated += saveEvidenceVerification(outcomes);
    },
  });
  return { ...summary, updated, durationMs: Date.now() - started };
}

import { openDatabase } from "./connection";
import { canonicalQuoteUrl, normalizeQuoteForMatch } from "../../shared/quoteMatch";
import { persistSourceCheck } from "./sourceChecks";
import { sourceCheckKey } from "../sourceVerification";
import {
  verifyEvidenceRows,
  type InspectionArchiveEntry,
  type VerificationOutcome,
  type VerificationRow,
} from "../quoteVerification";

/**
 * 证据引文的逐字核验落库（3.0 验收 5.2.2 / A-EVD）。
 *
 * - selectEvidenceForVerification：挑出还没有最终核验结论的证据行；
 * - saveEvidenceVerification：只更新核验字段，不改写 quote、主张或 verdict；
 * - verifyPendingEvidence：定时采集后的有界后台核验，并把页面快照归档进 source_checks。
 *
 * 2026-12-12 接上两处断口（此前 `requested=0`，证据环整条空转）：
 * 1. 候选状态加入 `paraphrase`。库里 549 条活跃证据**全**是 paraphrase，且
 *    549 条都有引文（平均 306 字）与 http 原文链接，却因为不在
 *    `('linked','unverified')` 里而从不被抓取核验——选择器把唯一存在的状态漏掉了。
 * 2. 核验成功后把页面快照与结论写进 `source_checks`（键 = 原文 URL + 归一化引句）。
 *    此前自动核验只改 `evidence.verification`，不留内容级凭证，所以网页端按语料现算
 *    事件时无法复用结论（该表 0 行）。
 */

/** 会进入核验队列的状态。`paraphrase` 在内：转述句同样可以到来源页逐字比对。 */
export const VERIFIABLE_STATUSES = ["linked", "unverified", "paraphrase"];

export interface PendingEvidenceStats {
  requested: number;
  urls: number;
  quote_verified: number;
  quote_not_found: number;
  quote_too_short: number;
  blocked: number;
  updated: number;
  archived: number;
  durationMs: number;
}

export function selectEvidenceForVerification(options: {
  limit: number;
  eventId?: string;
  statuses?: string[];
  includeBlockedWithinDays?: number;
}): VerificationRow[] {
  const db = openDatabase();
  const statuses = options.statuses?.length ? options.statuses : VERIFIABLE_STATUSES;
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
        `SELECT id, event_id, source_url, quote, article_id, verification AS prior_status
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
        // 写 storedStatus 而不是 status：转述句在来源页没命中时退回 paraphrase，
        // 不被记成"引文被证伪"（quote_not_found 会进管理端质量扣分）
        const changed = update.run(
          outcome.storedStatus,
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
  /** 关掉快照归档（默认开）：归档会写 source_checks，含正文全文 */
  archive?: boolean;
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
      archived: 0,
      durationMs: Date.now() - started,
    };
  }
  let updated = 0;
  let archived = 0;
  const { summary } = await verifyEvidenceRows(rows, {
    concurrency: options.concurrency ?? 4,
    onBatch: (outcomes) => {
      updated += saveEvidenceVerification(outcomes);
    },
    archive: options.archive === false ? undefined : (entry) => { archived += 1; archiveInspection(entry); },
  });
  return { ...summary, updated, archived, durationMs: Date.now() - started };
}

/**
 * 入库闸门回写档位：把这篇文章已经逐字命中的引文对应 evidence 行升到 quote_verified。
 *
 * 按「归一化后的引文内容」匹配而不是按 evidence.id：事件每天重新聚类，id 会变
 * （27,962 次事件编辑对 547 个活跃事件），而入库这一刻行可能还没被派生出来——
 * 那种情况下靠 source_checks 里的凭证 + 共享指纹索引一样生效。
 */
export function markEvidenceAligned(input: {
  articleId: string;
  sourceUrl: string;
  quotes: string[];
  note: string;
}): number {
  const wanted = new Set(
    input.quotes.map((quote) => normalizeQuoteForMatch(quote)).filter(Boolean)
  );
  if (!input.articleId || wanted.size === 0) return 0;
  const db = openDatabase();
  try {
    const rows = db
      .prepare(
        `SELECT id, quote, source_url FROM evidence
         WHERE active = 1 AND article_id = ?
           AND verification IN ('paraphrase','linked','unverified','blocked')`
      )
      .all(input.articleId) as unknown as Array<{ id: string; quote: string | null; source_url: string | null }>;
    const url = canonicalQuoteUrl(input.sourceUrl);
    const targets = rows.filter(
      (row) =>
        canonicalQuoteUrl(String(row.source_url || "")) === url &&
        wanted.has(normalizeQuoteForMatch(String(row.quote || "")))
    );
    if (targets.length === 0) return 0;
    const update = db.prepare(
      `UPDATE evidence SET verification = 'quote_verified', note = ?, updated_at = ? WHERE id = ?`
    );
    const at = new Date().toISOString();
    let changed = 0;
    db.exec("BEGIN");
    try {
      for (const row of targets) {
        changed += Number(update.run(input.note, at, row.id).changes || 0);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return changed;
  } finally {
    db.close();
  }
}

/**
 * 把一次抓取留成内容级凭证：键 = 原文 URL + 归一化引句，正文快照与结论一起入库。
 * blocked（没抓到正文）不归档，否则会把失败页当证据存下来。
 */
export function archiveInspection(entry: InspectionArchiveEntry): void {
  const { url, quote, result, outcome } = entry;
  if (outcome.storedStatus === "blocked" || !result?.pageText) return;
  persistSourceCheck(sourceCheckKey(url, quote), {
    ...result,
    status: outcome.storedStatus,
    quote,
    matchedOffset: outcome.offset,
    note: outcome.note,
    verifiedAt: new Date().toISOString(),
  });
}

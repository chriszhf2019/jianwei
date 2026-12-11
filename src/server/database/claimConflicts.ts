import crypto from "node:crypto";
import { openDatabase } from "./connection";
import { detectConflictCandidates, type ConflictCandidate } from "../../utils/claimConflicts";
import { NO_PERSIST } from "../settings";

export interface ConflictRow {
  id: string;
  eventId: string;
  leftClaimId: string;
  rightClaimId: string;
  leftClaimText: string;
  rightClaimText: string;
  leftEvidenceId: string | null;
  rightEvidenceId: string | null;
  leftQuote: string | null;
  rightQuote: string | null;
  leftSourceName: string | null;
  rightSourceName: string | null;
  leftSourceUrl: string | null;
  rightSourceUrl: string | null;
  leftPublishedAt: string | null;
  rightPublishedAt: string | null;
  field: string;
  leftValue: string;
  rightValue: string;
  reason: string;
  status: string;
  detectedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface EvidenceRevisionRow {
  id: string;
  eventId: string;
  evidenceId: string;
  supersedesId: string | null;
  field: string;
  oldValue: string;
  newValue: string;
  note: string;
  actor: string;
  createdAt: string;
  supersededQuote: string | null;
  supersededSourceName: string | null;
  supersededSourceUrl: string | null;
  supersededPublishedAt: string | null;
  supersededBy: string | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

/** 只登记候选；不修改主张 verdict，不生成结论。 */
export function detectEventConflicts(
  eventId: string,
): { detected: number; created: number; candidates: ConflictCandidate[] } {
  if (NO_PERSIST) return { detected: 0, created: 0, candidates: [] };
  const db = openDatabase();
  try {
    const claimRows = db
      .prepare(`SELECT id, text FROM claims WHERE event_id = ? AND active = 1 ORDER BY id ASC`)
      .all(eventId) as any[];
    const evidenceRows = db
      .prepare(
        `SELECT id, claim_id, quote, source_name, source_url, published_at, independence_group
         FROM evidence WHERE event_id = ? AND active = 1 ORDER BY id ASC`,
      )
      .all(eventId) as any[];
    const byClaim = new Map<string, any[]>();
    for (const row of evidenceRows) {
      const key = String(row.claim_id || "");
      if (!key) continue;
      if (!byClaim.has(key)) byClaim.set(key, []);
      byClaim.get(key)!.push(row);
    }
    const candidates = detectConflictCandidates(
      claimRows.map((row) => ({
        id: String(row.id),
        text: String(row.text || ""),
        evidence: (byClaim.get(String(row.id)) || []).map((item) => ({
          id: String(item.id),
          quote: item.quote ? String(item.quote) : null,
          sourceName: item.source_name ? String(item.source_name) : null,
          sourceUrl: item.source_url ? String(item.source_url) : null,
          publishedAt: item.published_at ? String(item.published_at) : null,
          independenceGroup: item.independence_group ? String(item.independence_group) : null,
        })),
      })),
    );
    const insert = db.prepare(
      `INSERT OR IGNORE INTO claim_conflicts (
        id, event_id, left_claim_id, right_claim_id, left_evidence_id, right_evidence_id,
        field, left_value, right_value, reason, status, detected_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'candidate', 'deterministic', ?, ?)`,
    );
    let created = 0;
    const at = nowIso();
    db.exec("BEGIN");
    try {
      for (const candidate of candidates) {
        const result = insert.run(
          candidate.id,
          eventId,
          candidate.leftClaimId,
          candidate.rightClaimId,
          candidate.leftEvidenceId,
          candidate.rightEvidenceId,
          candidate.field,
          candidate.leftValue,
          candidate.rightValue,
          candidate.reason,
          at,
          at,
        );
        if (Number(result.changes || 0) > 0) created += 1;
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return { detected: candidates.length, created, candidates };
  } finally {
    db.close();
  }
}

export interface ManualConflictInput {
  leftClaimId: string;
  rightClaimId: string;
  leftEvidenceId?: string | null;
  rightEvidenceId?: string | null;
  field?: string;
  leftValue?: string;
  rightValue?: string;
  reason?: string;
  actor?: string;
}

/** 人工确认的冲突：两个说法并列保留，状态直接为 confirmed。 */
export function createManualConflict(eventId: string, input: ManualConflictInput): string {
  const db = openDatabase();
  try {
    const at = nowIso();
    const left = db
      .prepare(`SELECT id FROM claims WHERE id = ? AND event_id = ? AND active = 1`)
      .get(input.leftClaimId, eventId) as any;
    const right = db
      .prepare(`SELECT id FROM claims WHERE id = ? AND event_id = ? AND active = 1`)
      .get(input.rightClaimId, eventId) as any;
    if (!left || !right) throw new Error("claim_not_in_event");
    const id = `cnf_${crypto.randomBytes(10).toString("hex")}`;
    db.prepare(
      `INSERT INTO claim_conflicts (
        id, event_id, left_claim_id, right_claim_id, left_evidence_id, right_evidence_id,
        field, left_value, right_value, reason, status, detected_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?)`,
    ).run(
      id,
      eventId,
      input.leftClaimId,
      input.rightClaimId,
      input.leftEvidenceId || null,
      input.rightEvidenceId || null,
      String(input.field || "数值"),
      String(input.leftValue || ""),
      String(input.rightValue || ""),
      String(input.reason || "人工确认：两个来源给出不同说法，二者并列保留。"),
      input.actor || "admin",
      at,
      at,
    );
    return id;
  } finally {
    db.close();
  }
}

export function confirmConflict(conflictId: string, actor = "admin"): boolean {
  if (NO_PERSIST) return false;
  const db = openDatabase();
  try {
    const result = db
      .prepare(`UPDATE claim_conflicts SET status = 'confirmed', detected_by = ?, updated_at = ? WHERE id = ?`)
      .run(actor, nowIso(), conflictId);
    return Number(result.changes || 0) > 0;
  } finally {
    db.close();
  }
}

export function listEventConflicts(eventId: string): ConflictRow[] {
  if (NO_PERSIST) return [];
  const db = openDatabase();
  try {
    const rows = db
      .prepare(
        `SELECT c.*,
                lc.text AS left_claim_text, rc.text AS right_claim_text,
                le.quote AS left_quote, re.quote AS right_quote,
                le.source_name AS left_source_name, re.source_name AS right_source_name,
                le.source_url AS left_source_url, re.source_url AS right_source_url,
                le.published_at AS left_published_at, re.published_at AS right_published_at
         FROM claim_conflicts c
         LEFT JOIN claims lc ON lc.id = c.left_claim_id
         LEFT JOIN claims rc ON rc.id = c.right_claim_id
         LEFT JOIN evidence le ON le.id = c.left_evidence_id
         LEFT JOIN evidence re ON re.id = c.right_evidence_id
         WHERE c.event_id = ?
         ORDER BY CASE c.status WHEN 'confirmed' THEN 0 WHEN 'candidate' THEN 1 ELSE 2 END,
                  c.created_at ASC, c.id ASC`,
      )
      .all(eventId) as any[];
    return rows.map((row) => ({
      id: String(row.id),
      eventId: String(row.event_id),
      leftClaimId: String(row.left_claim_id || ""),
      rightClaimId: String(row.right_claim_id || ""),
      leftClaimText: String(row.left_claim_text || ""),
      rightClaimText: String(row.right_claim_text || ""),
      leftEvidenceId: row.left_evidence_id ? String(row.left_evidence_id) : null,
      rightEvidenceId: row.right_evidence_id ? String(row.right_evidence_id) : null,
      leftQuote: row.left_quote ? String(row.left_quote) : null,
      rightQuote: row.right_quote ? String(row.right_quote) : null,
      leftSourceName: row.left_source_name ? String(row.left_source_name) : null,
      rightSourceName: row.right_source_name ? String(row.right_source_name) : null,
      leftSourceUrl: row.left_source_url ? String(row.left_source_url) : null,
      rightSourceUrl: row.right_source_url ? String(row.right_source_url) : null,
      leftPublishedAt: row.left_published_at ? String(row.left_published_at) : null,
      rightPublishedAt: row.right_published_at ? String(row.right_published_at) : null,
      field: String(row.field || ""),
      leftValue: String(row.left_value || ""),
      rightValue: String(row.right_value || ""),
      reason: String(row.reason || ""),
      status: String(row.status || "candidate"),
      detectedBy: String(row.detected_by || "deterministic"),
      createdAt: String(row.created_at || ""),
      updatedAt: String(row.updated_at || ""),
    }));
  } finally {
    db.close();
  }
}

export interface RevisionInput {
  evidenceId: string;
  supersedesId?: string | null;
  field?: string;
  oldValue?: string;
  newValue?: string;
  note?: string;
  actor?: string;
}

/** 修订只追加：旧证据标记 superseded_by，新证据与原记录都保留。 */
export function recordEvidenceRevision(eventId: string, input: RevisionInput): string {
  const db = openDatabase();
  try {
    const evidence = db
      .prepare(`SELECT id FROM evidence WHERE id = ? AND event_id = ? AND active = 1`)
      .get(input.evidenceId, eventId) as any;
    if (!evidence) throw new Error("evidence_not_in_event");
    const id = `rev_${crypto.randomBytes(10).toString("hex")}`;
    const at = nowIso();
    db.exec("BEGIN");
    try {
      db.prepare(
        `INSERT INTO evidence_revisions (
          id, event_id, evidence_id, supersedes_id, field, old_value, new_value, note, actor, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        eventId,
        input.evidenceId,
        input.supersedesId || null,
        String(input.field || "数值"),
        String(input.oldValue || ""),
        String(input.newValue || ""),
        String(input.note || ""),
        input.actor || "admin",
        at,
      );
      if (input.supersedesId) {
        db.prepare(`UPDATE evidence SET superseded_by = ?, updated_at = ? WHERE id = ? AND event_id = ?`).run(
          input.evidenceId,
          at,
          input.supersedesId,
          eventId,
        );
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return id;
  } finally {
    db.close();
  }
}

export function listEvidenceRevisions(eventId: string): EvidenceRevisionRow[] {
  if (NO_PERSIST) return [];
  const db = openDatabase();
  try {
    const rows = db
      .prepare(
        `SELECT r.*,
                e.quote AS superseded_quote,
                e.source_name AS superseded_source_name,
                e.source_url AS superseded_source_url,
                e.published_at AS superseded_published_at,
                e.superseded_by AS superseded_by
         FROM evidence_revisions r
         LEFT JOIN evidence e ON e.id = r.supersedes_id
         WHERE r.event_id = ?
         ORDER BY r.created_at DESC, r.id DESC`,
      )
      .all(eventId) as any[];
    return rows.map((row) => ({
      id: String(row.id),
      eventId: String(row.event_id),
      evidenceId: String(row.evidence_id),
      supersedesId: row.supersedes_id ? String(row.supersedes_id) : null,
      field: String(row.field || ""),
      oldValue: String(row.old_value || ""),
      newValue: String(row.new_value || ""),
      note: String(row.note || ""),
      actor: String(row.actor || "system"),
      createdAt: String(row.created_at || ""),
      supersededQuote: row.superseded_quote ? String(row.superseded_quote) : null,
      supersededSourceName: row.superseded_source_name ? String(row.superseded_source_name) : null,
      supersededSourceUrl: row.superseded_source_url ? String(row.superseded_source_url) : null,
      supersededPublishedAt: row.superseded_published_at ? String(row.superseded_published_at) : null,
      supersededBy: row.superseded_by ? String(row.superseded_by) : null,
    }));
  } finally {
    db.close();
  }
}

/** 采集后批量登记冲突候选：只扫 >=2 篇文章的活跃事件，避免全库空转。 */
export function detectCorpusConflicts(): { events: number; withCandidates: number; created: number } {
  if (NO_PERSIST) return { events: 0, withCandidates: 0, created: 0 };
  const db = openDatabase();
  let rows: any[] = [];
  try {
    rows = db
      .prepare(
        `SELECT id FROM events WHERE active = 1 AND article_count >= 2 ORDER BY independent_source_count DESC, article_count DESC`,
      )
      .all() as any[];
  } finally {
    db.close();
  }
  let withCandidates = 0;
  let created = 0;
  for (const row of rows) {
    const result = detectEventConflicts(String(row.id));
    if (result.detected > 0) withCandidates += 1;
    created += result.created;
  }
  return { events: rows.length, withCandidates, created };
}

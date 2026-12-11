import { NO_PERSIST } from "../settings";
import { openDatabase } from "./connection";

/** 反馈类型：分类纠偏 / 监控词别名匹配纠偏 */
export type UserFeedbackKind = "category_correction" | "watch_alias";

export const USER_FEEDBACK_KINDS: UserFeedbackKind[] = ["category_correction", "watch_alias"];

/** 反馈保留期（天）：默认 180 天，可用 JIANWEI_FEEDBACK_RETENTION_DAYS 覆盖，最低 7 天 */
export const USER_FEEDBACK_RETENTION_DAYS = Math.max(
  7,
  Number(process.env.JIANWEI_FEEDBACK_RETENTION_DAYS || 180) || 180
);

/** 导出时对用户标识做最小脱敏，仍保留前缀用于区分不同用户 */
function maskUserId(userId: unknown): string {
  const text = String(userId ?? "");
  if (!text) return "***";
  if (text.length <= 4) return "***";
  return `${text.slice(0, 3)}***`;
}

export interface UserFeedbackInput {
  userId: string;
  kind: UserFeedbackKind;
  targetType: string;
  targetId: string;
  fromValue?: string;
  toValue?: string;
  note?: string;
  payload?: Record<string, unknown>;
}

export interface UserFeedbackExportRow {
  id: number;
  userId: string;
  kind: string;
  targetType: string;
  targetId: string;
  fromValue?: string;
  toValue?: string;
  note?: string;
  payload?: unknown;
  status: 'pending' | 'processed';
  processedAt?: string;
  createdAt: string;
}

export interface UserFeedbackQuery {
  limit?: number;
  kind?: string;
  status?: string;
  /** 仅查看最近 N 天 */
  sinceDays?: number;
}

function clip(value: unknown, maxLength: number): string | null {
  const text = String(value ?? "").trim();
  return text ? text.slice(0, maxLength) : null;
}

/**
 * 写入一条纠偏反馈。仅追加记录供人工复核，
 * 不回写文章分类、不修改监控词匹配规则。
 */
export function saveUserFeedback(input: UserFeedbackInput): void {
  if (NO_PERSIST) return;
  const db = openDatabase();
  try {
    db.prepare(`
      INSERT INTO user_feedback (
        user_id, kind, target_type, target_id, from_value, to_value, note, payload, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(input.userId),
      input.kind,
      clip(input.targetType, 60) || "unknown",
      clip(input.targetId, 200) || "",
      clip(input.fromValue, 200),
      clip(input.toValue, 200),
      clip(input.note, 1000),
      input.payload ? JSON.stringify(input.payload).slice(0, 2000) : null,
      new Date().toISOString()
    );
  } finally {
    db.close();
  }
}

/** 管理端导出最近的纠偏反馈，供人工复核；支持按类型/处理状态/时间窗筛选。 */
export function listRecentUserFeedback(
  query: number | UserFeedbackQuery = 200
): UserFeedbackExportRow[] {
  if (NO_PERSIST) return [];
  const options: UserFeedbackQuery = typeof query === 'number' ? { limit: query } : query || {};
  const safeLimit = Math.max(1, Math.min(500, Number(options.limit) || 200));
  const conditions: string[] = [];
  const params: any[] = [];
  if (options.kind && USER_FEEDBACK_KINDS.includes(options.kind as UserFeedbackKind)) {
    conditions.push('kind = ?');
    params.push(String(options.kind));
  }
  if (options.status === 'pending' || options.status === 'processed') {
    conditions.push('status = ?');
    params.push(options.status);
  }
  const sinceDays = Number(options.sinceDays);
  if (Number.isFinite(sinceDays) && sinceDays > 0) {
    const cutoff = new Date(Date.now() - Math.min(365, Math.round(sinceDays)) * 24 * 3_600_000).toISOString();
    conditions.push('created_at >= ?');
    params.push(cutoff);
  }
  const db = openDatabase();
  try {
    const rows = db.prepare(`
      SELECT id, user_id, kind, target_type, target_id, from_value, to_value, note, payload,
             status, processed_at, created_at
      FROM user_feedback
      ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY created_at DESC
      LIMIT ?
    `).all(...params, safeLimit) as Array<Record<string, any>>;
    return rows.map((row) => ({
      id: Number(row.id),
      userId: maskUserId(row.user_id),
      kind: String(row.kind),
      targetType: String(row.target_type),
      targetId: String(row.target_id),
      ...(row.from_value ? { fromValue: String(row.from_value) } : {}),
      ...(row.to_value ? { toValue: String(row.to_value) } : {}),
      ...(row.note ? { note: String(row.note) } : {}),
      ...(row.payload ? { payload: safeParse(row.payload) } : {}),
      status: row.status === 'processed' ? 'processed' : 'pending',
      ...(row.processed_at ? { processedAt: String(row.processed_at) } : {}),
      createdAt: String(row.created_at),
    }));
  } finally {
    db.close();
  }
}

/** 标记一条反馈为已处理（仅管理端复核动作，不改写任何线上规则）。 */
export function markUserFeedbackProcessed(
  id: number,
  actor: string,
  status: 'pending' | 'processed' = 'processed'
): boolean {
  if (NO_PERSIST) return false;
  const feedbackId = Number(id);
  if (!Number.isFinite(feedbackId) || feedbackId <= 0) return false;
  const db = openDatabase();
  try {
    const now = status === 'processed' ? new Date().toISOString() : null;
    const result = db.prepare(`
      UPDATE user_feedback
      SET status = ?, processed_at = ?, processed_by = ?
      WHERE id = ?
    `).run(status, now, status === 'processed' ? String(actor).slice(0, 60) : null, feedbackId);
    return Number(result.changes) > 0;
  } finally {
    db.close();
  }
}

/**
 * 清理超过保留期的反馈记录。服务启动时执行一次，避免表无限增长。
 * 返回删除条数，便于启动日志如实记录。
 */
export function purgeExpiredUserFeedback(now = Date.now()): number {
  if (NO_PERSIST) return 0;
  const cutoff = new Date(now - USER_FEEDBACK_RETENTION_DAYS * 24 * 3_600_000).toISOString();
  const db = openDatabase();
  try {
    const result = db.prepare("DELETE FROM user_feedback WHERE created_at < ?").run(cutoff);
    return Number(result.changes) || 0;
  } finally {
    db.close();
  }
}

function safeParse(value: unknown): unknown {
  try {
    return JSON.parse(String(value));
  } catch {
    return undefined;
  }
}

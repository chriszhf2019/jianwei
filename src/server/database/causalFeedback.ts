import crypto from "node:crypto";
import { NO_PERSIST } from "../settings";
import { openDatabase } from "./connection";
import type { UserRole } from "./users";

export type CausalFeedbackVerdict = "accurate" | "weak";

const USER_ROLES: UserRole[] = ["admin", "analyst", "editor", "viewer"];

export interface CausalNodeFeedbackEntry {
  articleId: string;
  nodeId: string;
  nodeLabel: string;
  verdict: CausalFeedbackVerdict;
  note?: string;
  updatedAt: string;
}

export interface CausalNodeFeedbackStats {
  accurate: number;
  weak: number;
}

/** 写入/更新当前用户对某个因果节点的判断（同一用户同一节点只保留最新一条）。 */
export function saveCausalNodeFeedback(input: {
  userId: string;
  articleId: string;
  nodeId: string;
  nodeLabel: string;
  verdict: CausalFeedbackVerdict;
  note?: string;
}): void {
  if (NO_PERSIST) return;
  const now = new Date().toISOString();
  const db = openDatabase();
  try {
    db.prepare(`
      INSERT INTO causal_node_feedback (
        id, user_id, article_id, node_id, node_label, verdict, note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, article_id, node_id) DO UPDATE SET
        node_label = excluded.node_label,
        verdict = excluded.verdict,
        note = excluded.note,
        updated_at = excluded.updated_at
    `).run(
      `cf-${crypto.randomBytes(12).toString("hex")}`,
      String(input.userId),
      String(input.articleId),
      String(input.nodeId),
      String(input.nodeLabel || "").slice(0, 200),
      input.verdict,
      input.note ? String(input.note).slice(0, 500) : null,
      now,
      now
    );
  } finally {
    db.close();
  }
}

/** 当前用户在指定文章上的节点反馈（用于按钮选中态）。 */
export function listCausalNodeFeedback(userId: string, articleId: string): CausalNodeFeedbackEntry[] {
  if (NO_PERSIST || !userId || !articleId) return [];
  const db = openDatabase();
  try {
    const rows = db.prepare(`
      SELECT article_id, node_id, node_label, verdict, note, updated_at
      FROM causal_node_feedback
      WHERE user_id = ? AND article_id = ?
      ORDER BY updated_at DESC
    `).all(String(userId), String(articleId)) as Array<Record<string, any>>;
    return rows.map((row) => ({
      articleId: String(row.article_id),
      nodeId: String(row.node_id),
      nodeLabel: String(row.node_label || ""),
      verdict: row.verdict === "weak" ? "weak" : "accurate",
      ...(row.note ? { note: String(row.note) } : {}),
      updatedAt: String(row.updated_at),
    }));
  } finally {
    db.close();
  }
}

export interface CausalFeedbackStatsOptions {
  /** 仅统计最近 N 天的反馈；缺省为全部时间 */
  windowDays?: number;
  /** 仅统计指定角色的用户；缺省为全部角色 */
  role?: UserRole | string;
}

function normalizeScope(options: CausalFeedbackStatsOptions = {}): {
  windowDays: number | null;
  role: UserRole | null;
} {
  const rawDays = Number(options.windowDays);
  const windowDays = Number.isFinite(rawDays) && rawDays > 0 ? Math.min(365, Math.round(rawDays)) : null;
  const role = USER_ROLES.includes(String(options.role || "") as UserRole)
    ? (String(options.role) as UserRole)
    : null;
  return { windowDays, role };
}

/** 全站聚合：每个节点被多少用户判为准确/牵强（可按时间窗与用户角色过滤）。 */
export function getCausalFeedbackStats(
  articleId: string,
  options: CausalFeedbackStatsOptions = {}
): Record<string, CausalNodeFeedbackStats> {
  if (NO_PERSIST || !articleId) return {};
  const scope = normalizeScope(options);
  const db = openDatabase();
  try {
    const conditions = ["f.article_id = ?"];
    const params: any[] = [String(articleId)];
    if (scope.windowDays) {
      const cutoff = new Date(Date.now() - scope.windowDays * 24 * 60 * 60 * 1000).toISOString();
      conditions.push("f.updated_at >= ?");
      params.push(cutoff);
    }
    let join = "";
    if (scope.role) {
      join = "JOIN users u ON u.id = f.user_id";
      conditions.push("u.role = ?");
      params.push(scope.role);
    }
    const rows = db.prepare(`
      SELECT f.node_id, f.verdict, COUNT(*) AS count
      FROM causal_node_feedback f
      ${join}
      WHERE ${conditions.join(" AND ")}
      GROUP BY f.node_id, f.verdict
    `).all(...params) as Array<Record<string, any>>;
    const stats: Record<string, CausalNodeFeedbackStats> = {};
    for (const row of rows) {
      const nodeId = String(row.node_id);
      const count = Number(row.count) || 0;
      if (!stats[nodeId]) stats[nodeId] = { accurate: 0, weak: 0 };
      if (row.verdict === "weak") stats[nodeId].weak = count;
      else stats[nodeId].accurate = count;
    }
    return stats;
  } finally {
    db.close();
  }
}

/** 把请求参数归一成可回传给 UI 的统计口径，避免界面标注与实际查询条件漂移。 */
export function resolveCausalFeedbackScope(options: CausalFeedbackStatsOptions = {}): {
  windowDays: number | null;
  role: UserRole | null;
} {
  return normalizeScope(options);
}

export interface CausalFeedbackExportRow extends CausalNodeFeedbackEntry {
  userId: string;
}

/** 管理端导出最近的节点反馈，供评测与提示词迭代使用。 */
export function listRecentCausalFeedback(limit = 200): CausalFeedbackExportRow[] {
  if (NO_PERSIST) return [];
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 200));
  const db = openDatabase();
  try {
    const rows = db.prepare(`
      SELECT user_id, article_id, node_id, node_label, verdict, note, updated_at
      FROM causal_node_feedback
      ORDER BY updated_at DESC
      LIMIT ?
    `).all(safeLimit) as Array<Record<string, any>>;
    return rows.map((row) => ({
      userId: String(row.user_id),
      articleId: String(row.article_id),
      nodeId: String(row.node_id),
      nodeLabel: String(row.node_label || ""),
      verdict: row.verdict === "weak" ? "weak" : "accurate",
      ...(row.note ? { note: String(row.note) } : {}),
      updatedAt: String(row.updated_at),
    }));
  } finally {
    db.close();
  }
}

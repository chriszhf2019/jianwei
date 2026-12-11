/**
 * 批量生成埋点：首页通俗/脱水「本页批量生成」的成功率、失败分布与耗时。
 * 只用于运营评估，不参与生成逻辑。
 */
import { NO_PERSIST } from "../settings";
import { openDatabase } from "./connection";

export interface BatchRunEventInput {
  userId: string;
  skill: string;
  total: number;
  succeeded: number;
  failed: number;
  durationMs: number;
  stoppedReason?: string | null;
}

export interface BatchRunSummary {
  sinceDays: number;
  totalRuns: number;
  totalAttempts: number;
  totalSucceeded: number;
  totalFailed: number;
  successRate: number | null;
  averageDurationMs: number | null;
  bySkill: Array<{
    skill: string;
    runs: number;
    attempts: number;
    succeeded: number;
    failed: number;
    successRate: number | null;
    averageDurationMs: number | null;
  }>;
  failureReasons: Array<{ reason: string; count: number }>;
}

export function recordBatchRunEvent(input: BatchRunEventInput): void {
  if (NO_PERSIST) return;
  const skill = String(input.skill || "").slice(0, 40);
  if (!skill) return;
  const db = openDatabase();
  try {
    db.prepare(`
      INSERT INTO batch_run_events
        (user_id, skill, total, succeeded, failed, duration_ms, stopped_reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(input.userId || "local").slice(0, 80),
      skill,
      Math.max(0, Math.round(input.total)),
      Math.max(0, Math.round(input.succeeded)),
      Math.max(0, Math.round(input.failed)),
      Math.max(0, Math.round(input.durationMs)),
      input.stoppedReason ? String(input.stoppedReason).slice(0, 120) : null,
      new Date().toISOString()
    );
  } finally {
    db.close();
  }
}

export function summarizeBatchRuns(sinceDays = 30): BatchRunSummary {
  const days = Math.max(1, Math.min(365, Math.round(Number(sinceDays) || 30)));
  const empty: BatchRunSummary = {
    sinceDays: days,
    totalRuns: 0,
    totalAttempts: 0,
    totalSucceeded: 0,
    totalFailed: 0,
    successRate: null,
    averageDurationMs: null,
    bySkill: [],
    failureReasons: [],
  };
  if (NO_PERSIST) return empty;
  const cutoff = new Date(Date.now() - days * 24 * 3_600_000).toISOString();
  const db = openDatabase();
  try {
    const overall = db.prepare(`
      SELECT COUNT(*) AS runs, COALESCE(SUM(total), 0) AS attempts,
             COALESCE(SUM(succeeded), 0) AS succeeded, COALESCE(SUM(failed), 0) AS failed,
             AVG(duration_ms) AS avg_duration
      FROM batch_run_events WHERE created_at >= ?
    `).get(cutoff) as Record<string, any> | undefined;
    const bySkill = db.prepare(`
      SELECT skill, COUNT(*) AS runs, COALESCE(SUM(total), 0) AS attempts,
             COALESCE(SUM(succeeded), 0) AS succeeded, COALESCE(SUM(failed), 0) AS failed,
             AVG(duration_ms) AS avg_duration
      FROM batch_run_events WHERE created_at >= ?
      GROUP BY skill ORDER BY runs DESC
    `).all(cutoff) as Array<Record<string, any>>;
    const reasons = db.prepare(`
      SELECT COALESCE(stopped_reason, '未中止') AS reason, COUNT(*) AS count
      FROM batch_run_events WHERE created_at >= ?
      GROUP BY reason ORDER BY count DESC LIMIT 10
    `).all(cutoff) as Array<Record<string, any>>;

    const attempts = Number(overall?.attempts) || 0;
    const succeeded = Number(overall?.succeeded) || 0;
    return {
      sinceDays: days,
      totalRuns: Number(overall?.runs) || 0,
      totalAttempts: attempts,
      totalSucceeded: succeeded,
      totalFailed: Number(overall?.failed) || 0,
      successRate: attempts > 0 ? succeeded / attempts : null,
      averageDurationMs: overall?.avg_duration != null ? Number(overall.avg_duration) : null,
      bySkill: bySkill.map((row) => {
        const rowAttempts = Number(row.attempts) || 0;
        const rowSucceeded = Number(row.succeeded) || 0;
        return {
          skill: String(row.skill),
          runs: Number(row.runs) || 0,
          attempts: rowAttempts,
          succeeded: rowSucceeded,
          failed: Number(row.failed) || 0,
          successRate: rowAttempts > 0 ? rowSucceeded / rowAttempts : null,
          averageDurationMs: row.avg_duration != null ? Number(row.avg_duration) : null,
        };
      }),
      failureReasons: reasons.map((row) => ({ reason: String(row.reason), count: Number(row.count) || 0 })),
    };
  } finally {
    db.close();
  }
}

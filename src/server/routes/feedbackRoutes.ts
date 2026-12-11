import type { Express, Request, Response } from "express";
import {
  listRecentUserFeedback,
  markUserFeedbackProcessed,
  recordAuditEvent,
  recordBatchRunEvent,
  saveUserFeedback,
  summarizeBatchRuns,
  USER_FEEDBACK_KINDS,
  USER_FEEDBACK_RETENTION_DAYS,
  type UserFeedbackKind,
} from "../database";
import { NO_PERSIST } from "../settings";

export type RateLimiter = (req: Request, res: Response, next: () => void) => void;

function clip(value: unknown, maxLength: number): string {
  return String(value ?? "").trim().slice(0, maxLength);
}

/**
 * 纠偏反馈：只收集供人工复核。
 * 不写回文章分类、不修改监控词匹配规则，提交后的提示必须如实说明这一点。
 */
export function registerFeedbackRoutes(app: Express, applyRateLimit: RateLimiter): void {
  app.post("/api/feedback", applyRateLimit, (req: Request, res: Response) => {
    if (NO_PERSIST) return res.status(503).json({ error: "persistence_disabled" });
    const auth = (req as any).auth;
    if (!auth || auth.isGuest) {
      return res.status(401).json({
        error: "registration_required",
        message: "登录后才能提交纠偏反馈。",
      });
    }
    const kind = clip(req.body?.kind, 60) as UserFeedbackKind;
    if (!USER_FEEDBACK_KINDS.includes(kind)) {
      return res.status(400).json({ error: "invalid_feedback_kind" });
    }
    const targetType = clip(req.body?.targetType, 60);
    const targetId = clip(req.body?.targetId, 200);
    if (!targetType || !targetId) {
      return res.status(400).json({ error: "invalid_feedback_target" });
    }
    const fromValue = clip(req.body?.fromValue, 200);
    const toValue = clip(req.body?.toValue, 200);
    const note = clip(req.body?.note, 1000);
    // 分类纠偏必须给出目标分类；别名误匹配必须说明哪里不对
    if (kind === "category_correction" && !toValue) {
      return res.status(400).json({ error: "to_value_required", message: "请选择认为正确的分类。" });
    }
    if (kind === "watch_alias" && !note) {
      return res.status(400).json({ error: "note_required", message: "请说明这个监控词误匹配了什么。" });
    }

    let payload: Record<string, unknown> | undefined;
    if (req.body?.payload && typeof req.body.payload === "object" && !Array.isArray(req.body.payload)) {
      payload = req.body.payload;
    }

    saveUserFeedback({
      userId: auth.userId,
      kind,
      targetType,
      targetId,
      fromValue,
      toValue,
      note,
      payload,
    });
    recordAuditEvent({
      actor: auth.username,
      action: "user_feedback",
      entityType: targetType,
      entityId: targetId,
      metadata: { kind, toValue: toValue || undefined },
    });
    res.json({
      ok: true,
      message: "反馈已提交，供人工复核；不会即时改变线上分类或监控匹配结果。",
    });
  });

  // 管理端导出：供人工复核与后续规则迭代（/admin 前缀由鉴权中间件强制 admin）。
  app.get("/api/admin/user-feedback", (req: Request, res: Response) => {
    const limit = Number(req.query.limit) || 200;
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      ok: true,
      retentionDays: USER_FEEDBACK_RETENTION_DAYS,
      feedback: listRecentUserFeedback({
        limit,
        kind: String(req.query.kind || ""),
        status: String(req.query.status || ""),
        sinceDays: Number(req.query.sinceDays),
      }),
    });
  });

  // 批量生成埋点：客户端结束一次批量任务后上报（成功数/失败原因/耗时）
  app.post("/api/metrics/batch-run", applyRateLimit, (req: Request, res: Response) => {
    if (NO_PERSIST) return res.json({ ok: true, persisted: false });
    const auth = (req as any).auth;
    const skill = clip(req.body?.skill, 40);
    if (!skill) return res.status(400).json({ error: "skill_required" });
    const total = Number(req.body?.total);
    const succeeded = Number(req.body?.succeeded);
    const failed = Number(req.body?.failed);
    const durationMs = Number(req.body?.durationMs);
    if (![total, succeeded, failed, durationMs].every((value) => Number.isFinite(value) && value >= 0)) {
      return res.status(400).json({ error: "invalid_batch_metrics" });
    }
    recordBatchRunEvent({
      userId: auth && !auth.isGuest ? auth.userId : "guest",
      skill,
      total,
      succeeded,
      failed,
      durationMs,
      stoppedReason: clip(req.body?.stoppedReason, 120) || null,
    });
    res.json({ ok: true, persisted: true });
  });

  // 管理端查看批量任务成功率与失败分布
  app.get("/api/admin/batch-run-metrics", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      ok: true,
      ...summarizeBatchRuns(Number(req.query.sinceDays) || 30),
    });
  });

  // 管理端标记已处理：只改复核状态，不改写线上分类/监控规则
  app.post("/api/admin/user-feedback/:id/process", applyRateLimit, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const status = req.body?.status === "pending" ? "pending" : "processed";
    const actor = (req as any).auth?.username || "local";
    if (!markUserFeedbackProcessed(id, actor, status)) {
      return res.status(404).json({ error: "feedback_not_found" });
    }
    recordAuditEvent({
      actor,
      action: "user_feedback.process",
      entityType: "user_feedback",
      entityId: String(id),
      metadata: { status },
    });
    res.json({ ok: true, id, status });
  });
}

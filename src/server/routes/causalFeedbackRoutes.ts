import type { Express, Request, Response } from "express";
import {
  getCausalFeedbackStats,
  listCausalNodeFeedback,
  listRecentCausalFeedback,
  recordAuditEvent,
  resolveCausalFeedbackScope,
  saveCausalNodeFeedback,
} from "../database";
import { NO_PERSIST } from "../settings";

export type RateLimiter = (req: Request, res: Response, next: () => void) => void;

/** 因果图谱节点反馈：按用户保存，并为每个节点返回全站聚合。 */
export function registerCausalFeedbackRoutes(app: Express, applyRateLimit: RateLimiter): void {
  app.get("/api/causal-feedback", (req: Request, res: Response) => {
    const articleId = String(req.query.articleId || "").trim().slice(0, 120);
    if (!articleId) return res.status(400).json({ error: "articleId_required" });
    const auth = (req as any).auth;
    const mine = auth && !auth.isGuest ? listCausalNodeFeedback(auth.userId, articleId) : [];
    const scope = resolveCausalFeedbackScope({
      windowDays: Number(req.query.windowDays),
      role: String(req.query.role || ""),
    });
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      ok: true,
      mine,
      stats: getCausalFeedbackStats(articleId, {
        windowDays: scope.windowDays || undefined,
        role: scope.role || undefined,
      }),
      scope,
    });
  });

  // 管理端导出：供评测与提示词迭代（/admin 前缀由鉴权中间件强制 admin）。
  app.get("/api/admin/causal-feedback", (req: Request, res: Response) => {
    const limit = Number(req.query.limit) || 200;
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ ok: true, feedback: listRecentCausalFeedback(limit) });
  });

  app.post("/api/causal-feedback", applyRateLimit, (req: Request, res: Response) => {
    if (NO_PERSIST) return res.status(503).json({ error: "persistence_disabled" });
    const auth = (req as any).auth;
    if (!auth || auth.isGuest) {
      return res.status(401).json({
        error: "registration_required",
        message: "登录后才能提交节点反馈。",
      });
    }
    const articleId = String(req.body?.articleId || "").trim().slice(0, 120);
    const nodeId = String(req.body?.nodeId || "").trim().slice(0, 120);
    const nodeLabel = String(req.body?.nodeLabel || "").trim().slice(0, 200);
    const rawVerdict = String(req.body?.verdict || "");
    const verdict = rawVerdict === "weak" ? "weak" : rawVerdict === "accurate" ? "accurate" : null;
    if (!articleId || !nodeId || !verdict) {
      return res.status(400).json({ error: "invalid_feedback" });
    }
    saveCausalNodeFeedback({
      userId: auth.userId,
      articleId,
      nodeId,
      nodeLabel,
      verdict,
      note: req.body?.note,
    });
    recordAuditEvent({
      actor: auth.username,
      action: "causal_feedback",
      entityType: "article",
      entityId: articleId,
      metadata: { nodeId, verdict },
    });
    res.json({ ok: true, stats: getCausalFeedbackStats(articleId) });
  });
}

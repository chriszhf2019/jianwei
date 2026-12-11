import type { Express, Request, Response } from "express";
import {
  backfillArticleBodies,
  getArticleProcessingState,
  getProcessingQueue,
  getProcessingSummary,
  retryArticleExtraction,
} from "../processingPipeline";
import { recordAuditEvent } from "../database/audit";
import { NO_PERSIST } from "../settings";
import type { RateLimiter } from "./eventPublicRoutes";

/**
 * 处理流水线（3.0.2）：只读状态统计与队列；重试只补正文，不触发 AI。
 * 游客可读 summary/queue（情报中心背景拉取），重试需要编辑及以上角色（全局鉴权已拦截 viewer）。
 */
export function registerProcessingRoutes(app: Express, applyRateLimit: RateLimiter): void {
  app.get("/api/processing/summary", applyRateLimit, (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (NO_PERSIST) {
      return res.json({
        ok: true,
        summary: null,
        note: "当前为不落盘模式，没有可统计的处理状态。",
      });
    }
    try {
      res.json({ ok: true, summary: getProcessingSummary() });
    } catch (error: any) {
      console.error("processing summary error:", error);
      res.status(503).json({ ok: false, error: "processing_summary_unavailable", message: "处理状态暂时读不出来。" });
    }
  });

  app.get("/api/processing/article/:articleId", applyRateLimit, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (NO_PERSIST) return res.json({ ok: true, article: null, note: "当前为不落盘模式。" });
    try {
      const article = getArticleProcessingState(String(req.params.articleId || ""));
      if (!article) return res.status(404).json({ ok: false, error: "article_not_found" });
      res.json({ ok: true, article });
    } catch (error: any) {
      console.error("processing article error:", error);
      res.status(503).json({ ok: false, error: "processing_article_unavailable" });
    }
  });

  app.get("/api/processing/queue", applyRateLimit, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (NO_PERSIST) return res.json({ ok: true, items: [], totalPending: 0, note: "当前为不落盘模式。" });
    const limit = Number(req.query.limit || 20);
    try {
      res.json({ ok: true, ...getProcessingQueue(Number.isFinite(limit) ? limit : 20) });
    } catch (error: any) {
      console.error("processing queue error:", error);
      res.status(503).json({ ok: false, error: "processing_queue_unavailable", message: "处理队列暂时读不出来。" });
    }
  });

  // 重试正文抓取：只处理「正文未提取」的文章，成功后写回 content / contentBasis。
  // 请求体：{ articleId: string }；同一时间只允许一个重试任务，避免把目标站点打爆。
  //
  // 3.0.13：锁带持有时间。正常抓取一定会在预算内返回，但 2026-11-28 凌晨实际出现过
  // DNS 解析挂死、Promise 永不结束，锁一直为 true，之后整晚补正文都回 busy。
  // 现在超过 LOCK_STALE_MS 就视为上一个任务已僵死，自动释放并记审计，允许接管。
  const LOCK_STALE_MS = 3 * 60_000;
  let retrying = false;
  let retryingSince = 0;
  let backfilling = false;
  let backfillingSince = 0;
  const releaseStaleLock = (name: "retry" | "backfill", since: number): void => {
    const heldMs = Date.now() - since;
    if (name === "retry") {
      retrying = false;
      retryingSince = 0;
    } else {
      backfilling = false;
      backfillingSince = 0;
    }
    recordAuditEvent({
      actor: "system",
      action: "processing.lock_stale_released",
      entityType: "processing",
      entityId: name,
      status: "success",
      metadata: { heldMs, reason: "lock_held_too_long" },
    });
  };
  const reapStaleLocks = (): void => {
    const now = Date.now();
    if (retrying && retryingSince > 0 && now - retryingSince > LOCK_STALE_MS) releaseStaleLock("retry", retryingSince);
    if (backfilling && backfillingSince > 0 && now - backfillingSince > LOCK_STALE_MS) releaseStaleLock("backfill", backfillingSince);
  };

  app.post("/api/processing/retry", applyRateLimit, async (req: Request, res: Response) => {
    const articleId = String(req.body?.articleId || "").trim();
    if (!articleId) return res.status(400).json({ ok: false, error: "articleId_required", message: "缺少文章 id。" });
    reapStaleLocks();
    if (retrying || backfilling) {
      return res.status(429).json({ ok: false, error: "retry_busy", message: "上一次抓取还没结束，稍后再试。" });
    }
    retrying = true;
    retryingSince = Date.now();
    const actor = String((req as any).auth?.username || "local");
    try {
      const result = await retryArticleExtraction(articleId);
      recordAuditEvent({
        actor,
        action: result.ok ? "processing.retry_body.success" : "processing.retry_body.failed",
        entityType: "article",
        entityId: articleId,
        status: result.ok ? "success" : "error",
        metadata: result,
      });
      res.json({ ...result });
    } catch (error: any) {
      recordAuditEvent({
        actor,
        action: "processing.retry_body.error",
        entityType: "article",
        entityId: articleId,
        status: "error",
        metadata: { message: String(error?.message || error).slice(0, 300) },
      });
      res.status(500).json({ ok: false, error: "retry_failed", message: "抓取过程出错，已记入审计日志。" });
    } finally {
      retrying = false;
      retryingSince = 0;
    }
  });

  // 批量补正文：一次最多 10 篇、默认 45 秒预算，串行抓取后立即返回。
  // 前端按批次循环调用，可随时停止；同一时间只允许一个抓取任务。
  app.post("/api/processing/backfill", applyRateLimit, async (req: Request, res: Response) => {
    reapStaleLocks();
    if (retrying || backfilling) {
      return res.status(429).json({ ok: false, error: "backfill_busy", message: "上一批还在抓取，稍后再试。" });
    }
    backfilling = true;
    backfillingSince = Date.now();
    const actor = String((req as any).auth?.username || "local");
    const limit = Number(req.body?.limit || 5);
    const budgetMs = Number(req.body?.budgetMs || 45_000);
    try {
      const result = await backfillArticleBodies({
        limit: Number.isFinite(limit) ? limit : 5,
        budgetMs: Number.isFinite(budgetMs) ? budgetMs : 45_000,
      });
      recordAuditEvent({
        actor,
        action: "processing.backfill_batch",
        entityType: "processing",
        entityId: `batch_${Date.now()}`,
        status: "success",
        metadata: {
          attempted: result.attempted,
          succeeded: result.succeeded,
          failed: result.failed,
          remaining: result.remaining,
          elapsedMs: result.elapsedMs,
        },
      });
      res.json(result);
    } catch (error: any) {
      recordAuditEvent({
        actor,
        action: "processing.backfill_batch.error",
        entityType: "processing",
        entityId: `batch_${Date.now()}`,
        status: "error",
        metadata: { message: String(error?.message || error).slice(0, 300) },
      });
      res.status(500).json({ ok: false, error: "backfill_failed", message: "批量抓取出错，已记入审计日志。" });
    } finally {
      backfilling = false;
      backfillingSince = 0;
    }
  });
}

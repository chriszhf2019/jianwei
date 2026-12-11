import type { Express, Request, Response } from "express";
import {
  claimEvidenceStats,
  confirmConflict,
  createManualConflict,
  createMergeOverride,
  createSplitOverride,
  deactivateOverride,
  detectEventConflicts,
  eventPersistStats,
  listEventClaims,
  listEventConflicts,
  listEventTimeline,
  listEvidenceRevisions,
  recordEvidenceRevision,
  timelineSummary,
  getPersistedEvent,
  listOverrides,
  listPersistedEvents,
  persistCorpusEvents,
} from "../database";
import { serverCorpus } from "../corpus";
import { NO_PERSIST } from "../settings";

export type RateLimiter = (req: Request, res: Response, next: () => void) => void;

/**
 * 事件中心（3.0 P2-1）管理接口。
 *
 * 挂在 /api/admin 下，沿用既有管理员校验。事件快照由既有聚类引擎产生后落库；
 * 这里的重建按钮只重算并写入，不改变派生规则本身。
 */
export function registerEventCenterRoutes(app: Express, applyRateLimit: RateLimiter): void {
  app.get("/api/admin/events", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const limit = Number(req.query.limit);
    const offset = Number(req.query.offset);
    res.json({
      ok: true,
      persisted: !NO_PERSIST,
      stats: eventPersistStats(),
      claimStats: claimEvidenceStats(),
      timelineStats: timelineSummary(),
      events: listPersistedEvents(
        Number.isFinite(limit) && limit > 0 ? limit : 50,
        Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0,
      ),
    });
  });

  // 静态路径必须先注册，否则会被 /:id 抢先匹配。
  app.get("/api/admin/events/overrides", applyRateLimit, (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ ok: true, persisted: !NO_PERSIST, overrides: listOverrides(50) });
  });

  app.post("/api/admin/events/:id/merge", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const body = (req.body || {}) as { sourceIds?: unknown };
    const sourceIds = Array.isArray(body.sourceIds) ? body.sourceIds.map(String) : [];
    const result = createMergeOverride({
      targetId: String(req.params.id || ""),
      sourceIds,
      actor: "admin",
    });
    if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
    try {
      const stats = persistCorpusEvents(serverCorpus, { actor: "admin" });
      res.json({ ok: true, overrideId: result.id, stats });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: String(error?.message || error), overrideId: result.id });
    }
  });

  app.post("/api/admin/events/:id/split", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const body = (req.body || {}) as { articleIds?: unknown; title?: unknown };
    const articleIds = Array.isArray(body.articleIds) ? body.articleIds.map(String) : [];
    const result = createSplitOverride({
      parentId: String(req.params.id || ""),
      articleIds,
      title: String(body.title || ""),
      actor: "admin",
    });
    if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
    try {
      const stats = persistCorpusEvents(serverCorpus, { actor: "admin" });
      res.json({ ok: true, overrideId: result.id, newEventId: result.newEventId, stats });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: String(error?.message || error), overrideId: result.id });
    }
  });

  app.post("/api/admin/events/overrides/:id/undo", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ ok: false, error: "invalid_override_id" });
    }
    const result = deactivateOverride(id, "admin");
    if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
    try {
      const stats = persistCorpusEvents(serverCorpus, { actor: "admin" });
      res.json({ ok: true, stats });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: String(error?.message || error) });
    }
  });

  app.get("/api/admin/events/:id/claims", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ ok: true, persisted: !NO_PERSIST, claims: listEventClaims(String(req.params.id || "")) });
  });

  app.get("/api/admin/events/:id/timeline", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const kind = typeof req.query.kind === "string" && req.query.kind ? req.query.kind : undefined;
    res.json({
      ok: true,
      persisted: !NO_PERSIST,
      entries: listEventTimeline(String(req.params.id || ""), kind),
    });
  });

  app.get("/api/admin/events/:id", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const detail = getPersistedEvent(String(req.params.id || ""));
    if (!detail) {
      return res.status(404).json({ ok: false, error: "event_not_found" });
    }
    res.json({ ok: true, ...detail });
  });

  app.post("/api/admin/events/:id/conflicts/detect", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const result = detectEventConflicts(String(req.params.id || ""));
      res.json({ ok: true, ...result, conflicts: listEventConflicts(String(req.params.id || "")) });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: String(error?.message || error) });
    }
  });

  app.get("/api/admin/events/:id/conflicts", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const id = String(req.params.id || "");
    res.json({
      ok: true,
      conflicts: listEventConflicts(id),
      revisions: listEvidenceRevisions(id),
    });
  });

  app.post("/api/admin/events/:id/conflicts", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const eventId = String(req.params.id || "");
    const body = req.body || {};
    try {
      const id = createManualConflict(eventId, {
        leftClaimId: String(body.leftClaimId || ""),
        rightClaimId: String(body.rightClaimId || ""),
        leftEvidenceId: body.leftEvidenceId ? String(body.leftEvidenceId) : null,
        rightEvidenceId: body.rightEvidenceId ? String(body.rightEvidenceId) : null,
        field: body.field ? String(body.field) : undefined,
        leftValue: body.leftValue ? String(body.leftValue) : undefined,
        rightValue: body.rightValue ? String(body.rightValue) : undefined,
        reason: body.reason ? String(body.reason) : undefined,
        actor: String((req as any).auth?.username || "admin"),
      });
      res.json({ ok: true, id, conflicts: listEventConflicts(eventId) });
    } catch (error: any) {
      const code = String(error?.message || error);
      res.status(code === "claim_not_in_event" ? 400 : 500).json({ ok: false, error: code });
    }
  });

  app.post("/api/admin/events/:id/conflicts/:conflictId/confirm", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const eventId = String(req.params.id || "");
    const ok = confirmConflict(
      String(req.params.conflictId || ""),
      String((req as any).auth?.username || "admin"),
    );
    res.status(ok ? 200 : 404).json({ ok, conflicts: listEventConflicts(eventId) });
  });

  app.post("/api/admin/events/:id/revisions", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const eventId = String(req.params.id || "");
    const body = req.body || {};
    try {
      const id = recordEvidenceRevision(eventId, {
        evidenceId: String(body.evidenceId || ""),
        supersedesId: body.supersedesId ? String(body.supersedesId) : null,
        field: body.field ? String(body.field) : undefined,
        oldValue: body.oldValue ? String(body.oldValue) : undefined,
        newValue: body.newValue ? String(body.newValue) : undefined,
        note: body.note ? String(body.note) : undefined,
        actor: String((req as any).auth?.username || "admin"),
      });
      res.json({ ok: true, id, revisions: listEvidenceRevisions(eventId) });
    } catch (error: any) {
      const code = String(error?.message || error);
      res.status(code === "evidence_not_in_event" ? 400 : 500).json({ ok: false, error: code });
    }
  });

  app.post("/api/admin/events/rebuild", applyRateLimit, (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (NO_PERSIST) {
      return res.json({ ok: true, persisted: false, stats: null });
    }
    try {
      const stats = persistCorpusEvents(serverCorpus, { actor: "admin" });
      res.json({ ok: true, persisted: true, stats });
    } catch (error: any) {
      console.error("Event rebuild error:", error);
      res.status(500).json({ ok: false, error: String(error?.message || error) });
    }
  });
}

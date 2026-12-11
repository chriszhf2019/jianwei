import type { Express } from "express";
import {
  listEventOutcomeGroups,
  recordAuditEvent,
  recordEventOutcomeReview,
} from "../database";
import { NO_PERSIST } from "../settings";
import type { RateLimiter } from "./predictionRoutes";

/**
 * 事件结局双人盲评：列表（盲态不下发结论）+ 登记一条独立判定。
 */
export function registerEventOutcomeRoutes(app: Express, applyRateLimit: RateLimiter): void {
  app.get("/api/event-outcomes", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (NO_PERSIST) return res.json({ groups: [] });
    const auth = (req as any).auth;
    try {
      res.json({
        groups: listEventOutcomeGroups(auth?.userId, auth?.role === "admin"),
      });
    } catch (error) {
      console.error("[event-outcomes] list failed:", error);
      res.status(500).json({ error: "failed_to_list_event_outcomes" });
    }
  });

  app.post("/api/event-outcomes/:eventId/reviews", applyRateLimit, (req, res) => {
    if (NO_PERSIST) return res.status(503).json({ error: "event_outcome_persistence_disabled" });
    const eventId = String(req.params.eventId || "").trim();
    const auth = (req as any).auth;
    const result = recordEventOutcomeReview({
      eventId,
      ownerUserId: auth?.userId,
      reviewer: String(req.body?.reviewer || ""),
      verdict: String(req.body?.verdict || "") as any,
      title: String(req.body?.title || ""),
      basis: String(req.body?.basis || ""),
      sourceUrl: String(req.body?.sourceUrl || ""),
      grade: req.body?.grade,
      snapshotTiming: req.body?.snapshotTiming,
      caliberVersion: String(req.body?.caliberVersion || ""),
    });
    if (!result.ok) {
      return res
        .status(result.reason === "invalid" ? 400 : 409)
        .json({ error: `event_outcome_review_${result.reason}` });
    }
    recordAuditEvent({
      actor: String(result.review.reviewer),
      action: "event_outcome.review",
      entityType: "event",
      entityId: eventId,
      metadata: { verdict: result.review.verdict, hasBasis: Boolean(result.review.basis) },
    });
    res.status(201).json(result);
  });
}

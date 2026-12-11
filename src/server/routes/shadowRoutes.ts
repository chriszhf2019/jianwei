import type { Express } from "express";
import {
  listShadowJudgments,
  recordAuditEvent,
  recordShadowJudgment,
} from "../database";
import { NO_PERSIST } from "../settings";
import type { RateLimiter } from "./predictionRoutes";

/**
 * 影子判断：未立约事件的判断登记（反事实样本）与"放弃判断"登记。
 * 记录只写一次、不可修改；结局沿用事件双人盲评，未裁决前不下发。
 */
export function registerShadowRoutes(app: Express, applyRateLimit: RateLimiter): void {
  app.get("/api/shadow-judgments", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (NO_PERSIST) return res.json({ judgments: [] });
    const auth = (req as any).auth;
    try {
      res.json({
        judgments: listShadowJudgments(auth?.userId, auth?.role === "admin"),
      });
    } catch (error) {
      console.error("[shadow-judgments] list failed:", error);
      res.status(500).json({ error: "failed_to_list_shadow_judgments" });
    }
  });

  app.post("/api/shadow-judgments", applyRateLimit, (req, res) => {
    if (NO_PERSIST) return res.status(503).json({ error: "shadow_persistence_disabled" });
    const auth = (req as any).auth;
    const result = recordShadowJudgment({
      eventId: String(req.body?.eventId || ""),
      ownerUserId: auth?.userId,
      kind: String(req.body?.kind || "") as any,
      probability: req.body?.probability,
      rationale: String(req.body?.rationale || ""),
      title: String(req.body?.title || ""),
      grade: req.body?.grade,
      deadlineAt: req.body?.deadlineAt,
    });
    if (!result.ok) {
      return res
        .status(result.reason === "invalid" ? 400 : 409)
        .json({ error: `shadow_judgment_${result.reason}` });
    }
    recordAuditEvent({
      actor: String(auth?.userId || "local"),
      action: "shadow_judgment.record",
      entityType: "event",
      entityId: String(result.judgment.eventId),
      metadata: { kind: result.judgment.kind, probability: result.judgment.probability },
    });
    res.status(201).json(result);
  });
}

import type { Express } from "express";
import {
  listPostmortems,
  recordAuditEvent,
  recordPostmortem,
} from "../database";
import { NO_PERSIST } from "../settings";
import type { RateLimiter } from "./predictionRoutes";

/**
 * 判错复盘：错判契约的环节归因（故障树式无责复盘）。
 * 只对已结算、双人确认且用户判错的契约开放；一条契约写一次、不可修改。
 */
export function registerPostmortemRoutes(app: Express, applyRateLimit: RateLimiter): void {
  app.get("/api/postmortems", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (NO_PERSIST) return res.json({ records: [] });
    const auth = (req as any).auth;
    try {
      res.json({
        records: listPostmortems(auth?.userId, auth?.role === "admin"),
      });
    } catch (error) {
      console.error("[postmortems] list failed:", error);
      res.status(500).json({ error: "failed_to_list_postmortems" });
    }
  });

  app.post("/api/postmortems", applyRateLimit, (req, res) => {
    if (NO_PERSIST) return res.status(503).json({ error: "postmortem_persistence_disabled" });
    const auth = (req as any).auth;
    const result = recordPostmortem({
      contractId: String(req.body?.contractId || ""),
      ownerUserId: auth?.userId,
      stages: Array.isArray(req.body?.stages) ? req.body.stages : [],
      note: String(req.body?.note || ""),
    });
    if (!result.ok) {
      return res.status(result.reason === "invalid" ? 400 : 409).json({
        error: `postmortem_${result.reason}`,
      });
    }
    recordAuditEvent({
      actor: String(auth?.userId || "local"),
      action: "postmortem.record",
      entityType: "prediction_contract",
      entityId: result.record.contractId,
      metadata: { stages: result.record.stages },
    });
    res.status(201).json(result);
  });
}

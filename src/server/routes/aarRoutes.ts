import type { Express } from "express";
import { listAars, recordAar, recordAuditEvent } from "../database";
import { NO_PERSIST } from "../settings";
import type { RateLimiter } from "./predictionRoutes";

/**
 * AAR 复盘卡：已结算契约的行动后复盘（预期 / 实际 / 差异原因 / 保持与改进）。
 * 每条契约写一次、不可修改；不要求双人确认，也不要求判错。
 */
export function registerAarRoutes(app: Express, applyRateLimit: RateLimiter): void {
  app.get("/api/aars", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (NO_PERSIST) return res.json({ records: [] });
    const auth = (req as any).auth;
    try {
      res.json({
        records: listAars(auth?.userId, auth?.role === "admin"),
      });
    } catch (error) {
      console.error("[aars] list failed:", error);
      res.status(500).json({ error: "failed_to_list_aars" });
    }
  });

  app.post("/api/aars", applyRateLimit, (req, res) => {
    if (NO_PERSIST) return res.status(503).json({ error: "aar_persistence_disabled" });
    const auth = (req as any).auth;
    const result = recordAar({
      contractId: String(req.body?.contractId || ""),
      ownerUserId: auth?.userId,
      surprise: String(req.body?.surprise || ""),
      why: String(req.body?.why || ""),
      keep: String(req.body?.keep || ""),
      improve: String(req.body?.improve || ""),
    });
    if (!result.ok) {
      return res.status(result.reason === "invalid" ? 400 : 409).json({
        error: `aar_${result.reason}`,
      });
    }
    recordAuditEvent({
      actor: String(auth?.userId || "local"),
      action: "aar.record",
      entityType: "prediction_contract",
      entityId: result.record.contractId,
      metadata: { surprise: result.record.surprise },
    });
    res.status(201).json(result);
  });
}

import type { Express } from "express";
import type { RateLimiter } from "./eventPublicRoutes";
import { openDatabase } from "../database/connection";
import { entityDetail, listEntities } from "../database/entities";

/**
 * P2：实体索引的公开只读接口。
 * 实体与提及只来自事件快照（subject/entities），关系是同事件共现，标为未确认。
 */
export function registerEntityRoutes(app: Express, applyRateLimit: RateLimiter): void {
  app.get("/api/entities", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "public, max-age=120");
    const query = typeof req.query.q === "string" ? req.query.q : "";
    const limitRaw = Number(req.query.limit);
    const offsetRaw = Number(req.query.offset);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 100) : 30;
    const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.floor(offsetRaw) : 0;
    const db = openDatabase();
    res.json({
      ok: true,
      entities: listEntities(db, query, limit, offset),
      note: "实体从事件快照的主体与实体列表派生，按明确别名归并，不做语义合并。",
    });
  });

  // 必须注册在 /:id 之前的具体路径没有；/:id 兜底即可。
  app.get("/api/entities/:id", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "public, max-age=120");
    const id = String(req.params.id || "");
    const db = openDatabase();
    const detail = entityDetail(db, id);
    if (!detail) return res.status(404).json({ ok: false, error: "entity_not_found" });
    res.json({ ok: true, ...detail });
  });
}

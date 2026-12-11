import type { Express, Request, Response } from "express";
import { listSourceRows, sourceRegistryPayload } from "../database/sources";
import { NO_PERSIST } from "../settings";

export type RateLimiter = (req: Request, res: Response, next: () => void) => void;

/**
 * 信源注册表（3.0 P1）管理接口。
 *
 * 挂在 /api/admin 下，沿用既有中间件的管理员校验（非 admin → 403），
 * 不新增一套权限逻辑。所有数字来自 sources 表与 articles 表，页面不另算。
 */
export function registerSourceRegistryRoutes(app: Express, applyRateLimit: RateLimiter): void {
  app.get("/api/admin/sources", applyRateLimit, (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const payload = sourceRegistryPayload();
    res.json({
      ok: true,
      persisted: !NO_PERSIST,
      seeded: payload.seeded,
      sources: NO_PERSIST ? [] : listSourceRows(),
    });
  });

  app.get("/api/admin/sources/coverage", applyRateLimit, (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const payload = sourceRegistryPayload();
    res.json({
      ok: true,
      persisted: !NO_PERSIST,
      seeded: payload.seeded,
      coverage: payload.coverage,
      concentration: payload.concentration,
      history: payload.history,
      gaps: payload.gaps,
      generatedAt: new Date().toISOString(),
    });
  });
}

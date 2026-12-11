import type { Express, Request, Response } from "express";
import { loadDecisionCaseProjection } from "../decisionCases";
import type { RequestAuth } from "./authRoutes";

export type RateLimiter = (req: Request, res: Response, next: () => void) => void;

export function registerDecisionCaseRoutes(app: Express): void {
  app.get("/api/decision-cases", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const auth = (req as any).auth as RequestAuth;
    res.json(loadDecisionCaseProjection(auth.userId));
  });
}

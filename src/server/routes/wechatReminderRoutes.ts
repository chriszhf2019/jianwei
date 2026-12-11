import type { Express, Request, Response } from "express";
import {
  cancelWechatSubscription,
  consumeWechatReminderHandoff,
  createWechatReminderHandoff,
  getWechatSubscription,
  getUserPreferences,
  listPredictionContracts,
  recordAuditEvent,
  upsertWechatSubscription,
} from "../database";
import { NO_PERSIST } from "../settings";
import {
  exchangeWechatLoginCode,
  wechatReminderConfig,
} from "../wechatReminders";
import type { RequestAuth } from "./authRoutes";

export type RateLimiter = (req: Request, res: Response, next: () => void) => void;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function registerWechatReminderRoutes(
  app: Express,
  applyRateLimit: RateLimiter
): void {
  app.post("/api/wechat/reminders/handoff", applyRateLimit, (req, res) => {
    if (NO_PERSIST) return res.status(503).json({ error: "persistence_disabled" });
    const auth = (req as any).auth as RequestAuth;
    if (auth.isGuest || !auth.userId) {
      return res.status(401).json({ error: "registration_required" });
    }
    const config = wechatReminderConfig();
    if (!config.configured) {
      return res.status(503).json({
        error: "wechat_reminders_not_configured",
        message: "尚未配置微信小程序订阅消息模板。",
      });
    }
    // 预测契约到期提醒：复用同一订阅消息通道，decisionId 以 contract: 前缀区分
    const contractId = String(req.body?.contractId || "").trim();
    if (contractId) {
      const contract = listPredictionContracts(auth.userId).find(
        (item: any) => String(item?.id || "") === contractId
      );
      if (!contract) return res.status(404).json({ error: "prediction_contract_not_found" });
      if (String(contract.status || "") !== "pending") {
        return res.status(409).json({ error: "prediction_contract_not_pending" });
      }
      const dueAt = new Date(String(contract.targetVerificationDate || ""));
      if (Number.isNaN(dueAt.getTime())) {
        return res.status(400).json({ error: "contract_verification_date_invalid" });
      }
      if (dueAt.getTime() <= Date.now()) {
        return res.status(409).json({
          error: "contract_already_due",
          message: "契约已到验证日期，请先在站内完成回测。",
        });
      }
      const title = String(contract.question || contract.articleTitle || "预测契约到期提醒").slice(0, 60);
      const handoff = createWechatReminderHandoff({
        userId: auth.userId,
        decisionId: `contract:${contractId}`,
        title,
        dueAt: dueAt.toISOString(),
      });
      recordAuditEvent({
        actor: auth.username,
        action: "wechat_reminder.handoff",
        entityType: "prediction_contract",
        entityId: contractId,
        metadata: { dueAt: handoff.dueAt, expiresAt: handoff.expiresAt },
      });
      return res.status(201).json({
        ok: true,
        handoff: handoff.code,
        templateId: config.templateId,
        dueAt: handoff.dueAt,
      });
    }

    const decisionId = String(req.body?.decisionId || "").trim();
    if (!decisionId) return res.status(400).json({ error: "decision_id_required" });
    const preferences = getUserPreferences(auth.userId);
    const packets = Array.isArray(preferences.payload?.decisionPackets)
      ? preferences.payload.decisionPackets
      : [];
    const packet = packets.find((item: any) => String(item?.id || "") === decisionId);
    if (!packet) return res.status(404).json({ error: "decision_packet_not_found" });
    if (packet.status === "reviewed") {
      return res.status(409).json({ error: "decision_packet_already_reviewed" });
    }
    const dueAt = new Date(String(packet.reviewAt || ""));
    if (Number.isNaN(dueAt.getTime())) {
      return res.status(400).json({ error: "decision_review_date_invalid" });
    }
    if (dueAt.getTime() <= Date.now()) {
      return res.status(409).json({
        error: "decision_already_due",
        message: "决策包已经到期，请先在站内完成复盘。",
      });
    }
    const handoff = createWechatReminderHandoff({
      userId: auth.userId,
      decisionId,
      title: String(packet.title || "决策包复盘提醒"),
      dueAt: dueAt.toISOString(),
    });
    recordAuditEvent({
      actor: auth.username,
      action: "wechat_reminder.handoff",
      entityType: "decision_packet",
      entityId: decisionId,
      metadata: { dueAt: handoff.dueAt, expiresAt: handoff.expiresAt },
    });
    res.status(201).json({
      ok: true,
      handoff: handoff.code,
      templateId: config.templateId,
      dueAt: handoff.dueAt,
    });
  });

  app.post("/api/wechat/reminders/subscribe", applyRateLimit, async (req, res) => {
    if (NO_PERSIST) return res.status(503).json({ error: "persistence_disabled" });
    const config = wechatReminderConfig();
    if (!config.configured) {
      return res.status(503).json({ error: "wechat_reminders_not_configured" });
    }
    const handoffCode = String(req.body?.handoff || "").trim();
    const loginCode = String(req.body?.loginCode || "").trim();
    if (!handoffCode || !loginCode) {
      return res.status(400).json({ error: "handoff_and_login_code_required" });
    }
    const handoff = consumeWechatReminderHandoff(handoffCode);
    if (!handoff) {
      return res.status(400).json({ error: "handoff_invalid_or_expired" });
    }
    try {
      const login = await exchangeWechatLoginCode(loginCode);
      const subscription = upsertWechatSubscription({
        userId: handoff.userId,
        openid: login.openid,
        templateId: config.templateId,
        decisionId: handoff.decisionId,
        title: handoff.title,
        dueAt: handoff.dueAt,
      });
      recordAuditEvent({
        actor: `wechat:${login.openid.slice(0, 8)}`,
        action: "wechat_reminder.subscribe",
        entityType: "decision_packet",
        entityId: handoff.decisionId,
        metadata: { dueAt: subscription.dueAt },
      });
      res.status(201).json({
        ok: true,
        subscription: {
          id: subscription.id,
          decisionId: subscription.decisionId,
          dueAt: subscription.dueAt,
          status: subscription.status,
        },
      });
    } catch (error: any) {
      res.status(502).json({
        error: "wechat_subscription_failed",
        reason: String(error?.message || error),
      });
    }
  });

  app.get("/api/wechat/reminders/status", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const auth = (req as any).auth as RequestAuth;
    if (auth.isGuest) return res.status(401).json({ error: "registration_required" });
    const decisionId = String(req.query.decisionId || "").trim();
    if (!decisionId) return res.status(400).json({ error: "decision_id_required" });
    const subscription = NO_PERSIST
      ? null
      : getWechatSubscription(auth.userId, decisionId);
    res.json({ enabled: wechatReminderConfig().configured, subscription });
  });

  app.delete("/api/wechat/reminders/:decisionId", applyRateLimit, (req, res) => {
    if (NO_PERSIST) return res.status(503).json({ error: "persistence_disabled" });
    const auth = (req as any).auth as RequestAuth;
    if (auth.isGuest) return res.status(401).json({ error: "registration_required" });
    const decisionId = String(req.params.decisionId || "").trim();
    if (!isNonEmptyString(decisionId)) {
      return res.status(400).json({ error: "decision_id_required" });
    }
    const canceled = cancelWechatSubscription(auth.userId, decisionId);
    if (canceled) {
      recordAuditEvent({
        actor: auth.username,
        action: "wechat_reminder.cancel",
        entityType: "decision_packet",
        entityId: decisionId,
      });
    }
    res.json({ ok: true, canceled });
  });
}

import crypto from "node:crypto";
import fs from "node:fs";
import { databaseFile, openDatabase } from "./connection";
import { listPredictionContracts } from "./predictions";

export interface WechatReminderHandoff {
  code: string;
  userId: string;
  decisionId: string;
  title: string;
  dueAt: string;
  expiresAt: string;
}

export interface WechatSubscription {
  id: string;
  userId: string;
  openid: string;
  templateId: string;
  decisionId: string;
  title: string;
  dueAt: string;
  status: 'pending' | 'sent' | 'error' | 'canceled';
  attempts: number;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
  sentAt?: string | null;
}

function rowToSubscription(row: any): WechatSubscription {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    openid: String(row.openid),
    templateId: String(row.template_id),
    decisionId: String(row.decision_id),
    title: String(row.title),
    dueAt: String(row.due_at),
    status: row.status,
    attempts: Number(row.attempts || 0),
    lastError: row.last_error || null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    sentAt: row.sent_at || null,
  };
}

export function createWechatReminderHandoff(input: {
  userId: string;
  decisionId: string;
  title: string;
  dueAt: string;
  ttlMinutes?: number;
}): WechatReminderHandoff {
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + Math.max(5, Math.min(30, input.ttlMinutes || 10)) * 60_000
  ).toISOString();
  const handoff: WechatReminderHandoff = {
    code: crypto.randomBytes(24).toString('base64url'),
    userId: input.userId,
    decisionId: input.decisionId,
    title: String(input.title).trim().slice(0, 80),
    dueAt: new Date(input.dueAt).toISOString(),
    expiresAt,
  };
  const db = openDatabase();
  try {
    db.prepare(
      "DELETE FROM wechat_reminder_handoffs WHERE expires_at < ?"
    ).run(now.toISOString());
    db.prepare(`
      INSERT INTO wechat_reminder_handoffs
        (code, user_id, decision_id, title, due_at, expires_at, used_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
    `).run(
      handoff.code,
      handoff.userId,
      handoff.decisionId,
      handoff.title,
      handoff.dueAt,
      handoff.expiresAt,
      now.toISOString()
    );
    return handoff;
  } finally {
    db.close();
  }
}

export function consumeWechatReminderHandoff(
  code: string
): WechatReminderHandoff | null {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(code)) return null;
  const db = openDatabase();
  try {
    const row = db.prepare(`
      SELECT code, user_id, decision_id, title, due_at, expires_at
      FROM wechat_reminder_handoffs
      WHERE code = ? AND used_at IS NULL AND expires_at >= ?
    `).get(code, new Date().toISOString()) as any;
    if (!row) return null;
    const updated = db.prepare(
      "UPDATE wechat_reminder_handoffs SET used_at = ? WHERE code = ? AND used_at IS NULL"
    ).run(new Date().toISOString(), code);
    if (Number(updated.changes) !== 1) return null;
    return {
      code: String(row.code),
      userId: String(row.user_id),
      decisionId: String(row.decision_id),
      title: String(row.title),
      dueAt: String(row.due_at),
      expiresAt: String(row.expires_at),
    };
  } finally {
    db.close();
  }
}

export function upsertWechatSubscription(input: {
  userId: string;
  openid: string;
  templateId: string;
  decisionId: string;
  title: string;
  dueAt: string;
}): WechatSubscription {
  const db = openDatabase();
  const now = new Date().toISOString();
  try {
    db.prepare(`
      INSERT INTO wechat_subscriptions
        (id, user_id, openid, template_id, decision_id, title, due_at, status, attempts, last_error, created_at, updated_at, sent_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL, ?, ?, NULL)
      ON CONFLICT(openid, decision_id) DO UPDATE SET
        user_id = excluded.user_id,
        template_id = excluded.template_id,
        title = excluded.title,
        due_at = excluded.due_at,
        status = 'pending',
        attempts = 0,
        last_error = NULL,
        updated_at = excluded.updated_at,
        sent_at = NULL
    `).run(
      crypto.randomUUID(),
      input.userId,
      input.openid,
      input.templateId,
      input.decisionId,
      input.title,
      input.dueAt,
      now,
      now
    );
    const row = db.prepare(
      "SELECT * FROM wechat_subscriptions WHERE openid = ? AND decision_id = ?"
    ).get(input.openid, input.decisionId) as any;
    return rowToSubscription(row);
  } finally {
    db.close();
  }
}

export function listDueWechatSubscriptions(
  nowIso = new Date().toISOString(),
  limit = 20
): WechatSubscription[] {
  if (!fs.existsSync(databaseFile())) return [];
  const db = openDatabase();
  try {
    const rows = db.prepare(`
      SELECT * FROM wechat_subscriptions
      WHERE status = 'pending' AND due_at <= ? AND attempts < 3
      ORDER BY due_at ASC
      LIMIT ?
    `).all(nowIso, Math.max(1, Math.min(100, limit))) as any[];
    return rows.map(rowToSubscription);
  } finally {
    db.close();
  }
}

export function markWechatSubscriptionSent(id: string): void {
  const now = new Date().toISOString();
  const db = openDatabase();
  try {
    db.prepare(`
      UPDATE wechat_subscriptions
      SET status = 'sent', attempts = attempts + 1, last_error = NULL,
          sent_at = ?, updated_at = ?
      WHERE id = ?
    `).run(now, now, id);
  } finally {
    db.close();
  }
}

export function markWechatSubscriptionError(id: string, error: string): void {
  const now = new Date().toISOString();
  const db = openDatabase();
  try {
    db.prepare(`
      UPDATE wechat_subscriptions
      SET status = CASE WHEN attempts + 1 >= 3 THEN 'error' ELSE 'pending' END,
          attempts = attempts + 1,
          last_error = ?,
          updated_at = ?
      WHERE id = ?
    `).run(String(error).slice(0, 500), now, id);
  } finally {
    db.close();
  }
}

export function getWechatSubscription(
  userId: string,
  decisionId: string
): WechatSubscription | null {
  if (!fs.existsSync(databaseFile())) return null;
  const db = openDatabase();
  try {
    const row = db.prepare(`
      SELECT * FROM wechat_subscriptions
      WHERE user_id = ? AND decision_id = ?
      ORDER BY updated_at DESC LIMIT 1
    `).get(userId, decisionId) as any;
    return row ? rowToSubscription(row) : null;
  } finally {
    db.close();
  }
}

export function cancelWechatSubscription(
  userId: string,
  decisionId: string
): boolean {
  const db = openDatabase();
  try {
    const result = db.prepare(`
      UPDATE wechat_subscriptions
      SET status = 'canceled', updated_at = ?
      WHERE user_id = ? AND decision_id = ? AND status = 'pending'
    `).run(new Date().toISOString(), userId, decisionId);
    return Number(result.changes) > 0;
  } finally {
    db.close();
  }
}

export function reconcileWechatSubscriptions(
  userId: string,
  decisionPackets: any[]
): { updated: number; canceled: number } {
  const db = openDatabase();
  const now = new Date();
  let updated = 0;
  let canceled = 0;
  try {
    // 预测契约到期提醒：契约账本在服务端，需要与决策包一起对账，避免被误判为“已删除”
    const contracts = listPredictionContracts(userId);
    const rows = db.prepare(`
      SELECT id, decision_id FROM wechat_subscriptions
      WHERE user_id = ? AND status = 'pending'
    `).all(userId) as Array<{ id: string; decision_id: string }>;
    for (const row of rows) {
      if (String(row.decision_id).startsWith('contract:')) {
        const contractId = String(row.decision_id).slice('contract:'.length);
        const contract = contracts.find((item: any) => String(item?.id || '') === contractId);
        const dueAt = contract ? new Date(String(contract.targetVerificationDate || '')) : null;
        if (
          !contract
          || String(contract.status || '') !== 'pending'
          || !dueAt
          || Number.isNaN(dueAt.getTime())
          || dueAt.getTime() <= now.getTime()
        ) {
          const result = db.prepare(`
            UPDATE wechat_subscriptions
            SET status = 'canceled', updated_at = ?
            WHERE id = ? AND status = 'pending'
          `).run(now.toISOString(), row.id);
          canceled += Number(result.changes || 0);
          continue;
        }
        const result = db.prepare(`
          UPDATE wechat_subscriptions
          SET title = ?, due_at = ?, updated_at = ?
          WHERE id = ? AND status = 'pending'
        `).run(
          String(contract.question || contract.articleTitle || '预测契约到期提醒').slice(0, 80),
          dueAt.toISOString(),
          now.toISOString(),
          row.id
        );
        updated += Number(result.changes || 0);
        continue;
      }
      const packet = decisionPackets.find(
        (item) => String(item?.id || '') === String(row.decision_id)
      );
      const reviewAt = packet ? new Date(String(packet.reviewAt || '')) : null;
      if (
        !packet
        || packet.status === 'reviewed'
        || !reviewAt
        || Number.isNaN(reviewAt.getTime())
        || reviewAt.getTime() <= now.getTime()
      ) {
        const result = db.prepare(`
          UPDATE wechat_subscriptions
          SET status = 'canceled', updated_at = ?
          WHERE id = ? AND status = 'pending'
        `).run(now.toISOString(), row.id);
        canceled += Number(result.changes || 0);
        continue;
      }
      const result = db.prepare(`
        UPDATE wechat_subscriptions
        SET title = ?, due_at = ?, updated_at = ?
        WHERE id = ? AND status = 'pending'
      `).run(
        String(packet.title || '决策包复盘提醒').slice(0, 80),
        reviewAt.toISOString(),
        now.toISOString(),
        row.id
      );
      updated += Number(result.changes || 0);
    }
    return { updated, canceled };
  } finally {
    db.close();
  }
}

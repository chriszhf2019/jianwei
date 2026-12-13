import crypto from "node:crypto";
import { tierFromLegacyGrade, type EvidenceTier } from "../../shared/judgmentVocabulary";
import { openDatabase } from "./connection";
import { listEventOutcomeGroups } from "./eventOutcomes";

/**
 * 影子判断（反事实登记）。
 *
 * 用户看过、想过、但没有立约的事件，也记一笔判断（"这事最终会成立"的概率），
 * 到期后随事件结局的两人一致裁决一起结算。它回答的问题不是"你准不准"，
 * 而是"你挑题挑出了多少虚高"——主样本只统计签了约的题，天然带选择偏差。
 *
 * 每条事件每人只能登记一次（影子或放弃二选一），登记后不可改：反事实一旦能改就没有意义。
 */

export type ShadowKind = "shadow" | "abandon";
const KINDS = new Set<string>(["shadow", "abandon"]);

export interface ShadowJudgmentInput {
  eventId: string;
  ownerUserId?: string;
  kind: ShadowKind;
  probability?: number | null;
  rationale?: string;
  title?: string;
  grade?: string;
  deadlineAt?: string;
}

export interface ShadowJudgmentView {
  eventId: string;
  kind: ShadowKind;
  probability?: number;
  rationale: string;
  title: string;
  grade?: EvidenceTier;
  deadlineAt?: string;
  createdAt: string;
  integrityValid: boolean;
  /** 事件结局：只有两人一致裁决后才下发；其余情况为 null。 */
  outcome: "confirmed" | "refuted" | "undetermined" | null;
  outcomeStatus: "unregistered" | "pending" | "disputed" | "agreed";
}

function shadowIntegrityHash(payload: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function clampText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

export function recordShadowJudgment(
  input: ShadowJudgmentInput
):
  | { ok: true; judgment: Record<string, any> }
  | { ok: false; reason: "invalid" | "already_recorded" } {
  const eventId = clampText(input.eventId, 200);
  const kind = String(input.kind || "");
  if (!eventId || !KINDS.has(kind)) return { ok: false, reason: "invalid" };

  const rationale = clampText(input.rationale, 500);
  let probability: number | null = null;
  if (kind === "shadow") {
    const value = Number(input.probability);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      return { ok: false, reason: "invalid" };
    }
    probability = Math.round(value * 10) / 10;
  } else if (rationale.length < 2) {
    // 放弃也必须给一句理由：没有理由的放弃和遗忘没有区别。
    return { ok: false, reason: "invalid" };
  }

  const now = new Date().toISOString();
  const judgment = {
    eventId,
    kind: kind as ShadowKind,
    probability,
    rationale,
    title: clampText(input.title, 200),
    // 只认共享证据轴；历史客户端传来的 strong/medium/weak 在写盘前归一，脏值不落盘。
    grade: tierFromLegacyGrade(input.grade) ?? undefined,
    deadlineAt: clampText(input.deadlineAt, 40) || undefined,
    createdAt: now,
  };
  const payload = JSON.stringify(judgment);
  const integrityHash = shadowIntegrityHash(judgment);

  const db = openDatabase();
  try {
    db.prepare(
      `INSERT INTO shadow_judgments (
        event_id, owner_user_id, kind, probability, rationale, title, grade,
        deadline_at, payload, integrity_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      eventId,
      clampText(input.ownerUserId, 120) || "local",
      judgment.kind,
      probability,
      rationale,
      judgment.title,
      judgment.grade || null,
      judgment.deadlineAt || null,
      payload,
      integrityHash,
      now
    );
    return { ok: true, judgment: { ...judgment, integrityValid: true } };
  } catch (error: any) {
    if (String(error?.message || error).includes("UNIQUE")) {
      return { ok: false, reason: "already_recorded" };
    }
    throw error;
  } finally {
    db.close();
  }
}

/** 列出影子/放弃记录，并按事件结局（两人一致裁决）给出结果；盲态不下发。 */
export function listShadowJudgments(ownerUserId?: string, includeAll = false): ShadowJudgmentView[] {
  const outcomeByEvent = new Map(
    listEventOutcomeGroups(ownerUserId, includeAll).map((group) => [group.eventId, group])
  );

  const db = openDatabase();
  try {
    const rows = db.prepare(
      `SELECT event_id, kind, probability, rationale, title, grade, deadline_at,
              payload, integrity_hash, created_at
       FROM shadow_judgments
       ${includeAll ? "" : "WHERE owner_user_id = ?"}
       ORDER BY created_at DESC`
    ).all(...(includeAll ? [] : [String(ownerUserId || "local")])) as any[];

    return rows.map((row) => {
      let payload: Record<string, any> = {};
      try {
        payload = JSON.parse(String(row.payload));
      } catch {
        payload = {};
      }
      const integrityValid = shadowIntegrityHash(payload) === String(row.integrity_hash);
      const group = outcomeByEvent.get(String(row.event_id));
      const outcomeStatus: ShadowJudgmentView["outcomeStatus"] = group
        ? group.status
        : "unregistered";
      const probability = row.probability === null || row.probability === undefined
        ? undefined
        : Number(row.probability);
      return {
        eventId: String(row.event_id),
        kind: String(row.kind) as ShadowKind,
        ...(probability === undefined ? {} : { probability }),
        rationale: String(row.rationale || "").slice(0, 500),
        title: String(row.title || "").slice(0, 200),
        grade: tierFromLegacyGrade(String(row.grade)) ?? undefined,
        ...(row.deadline_at ? { deadlineAt: String(row.deadline_at) } : {}),
        createdAt: String(row.created_at),
        integrityValid,
        outcome: group && group.status === "agreed" ? group.consensus || null : null,
        outcomeStatus,
      };
    });
  } finally {
    db.close();
  }
}

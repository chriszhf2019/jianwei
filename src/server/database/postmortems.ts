import crypto from "node:crypto";
import { openDatabase } from "./connection";
import { listPredictionContracts } from "./predictions";
import { POSTMORTEM_STAGE_MAP, type PostmortemStage } from "../../utils/postmortem";

/**
 * 判错复盘（故障树式无责归因）。
 *
 * 只有已结算、双人复核确认、且用户这一侧判错的契约才能复盘；归因写到判断链的具体环节
 * （取数/取证/框架/赋值/口径/时点/结算/运气），一条契约一条记录，写一次不可修改。
 * 纯"运气"必须单独成立：流程各环节没问题时才允许只归给运气。
 */

export interface PostmortemInput {
  contractId: string;
  ownerUserId?: string;
  stages?: string[];
  note?: string;
}

export interface PostmortemView {
  contractId: string;
  stages: PostmortemStage[];
  note: string;
  createdAt: string;
  integrityValid: boolean;
}

function postmortemIntegrityHash(payload: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function clampText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

export function recordPostmortem(
  input: PostmortemInput
):
  | { ok: true; record: PostmortemView }
  | { ok: false; reason: "invalid" | "not_eligible" | "already_recorded" } {
  const contractId = clampText(input.contractId, 200);
  if (!contractId) return { ok: false, reason: "invalid" };

  const stages = [...new Set(Array.isArray(input.stages) ? input.stages : [])]
    .map((stage) => String(stage))
    .filter((stage) => POSTMORTEM_STAGE_MAP.has(stage as PostmortemStage)) as PostmortemStage[];
  if (stages.length === 0 || stages.length !== (Array.isArray(input.stages) ? new Set(input.stages).size : 0)) {
    // 含未知环节按无效处理，不悄悄丢弃。
    return { ok: false, reason: "invalid" };
  }
  const random = stages.includes("random");
  if (random && stages.length > 1) {
    // "运气"与流程环节互斥：流程没问题才叫运气。
    return { ok: false, reason: "invalid" };
  }
  const note = clampText(input.note, 500);
  if (!random && note.length < 2) {
    // 归到流程环节就必须写一句下一步加什么检查，否则复盘没有产出。
    return { ok: false, reason: "invalid" };
  }

  const ownerUserId = clampText(input.ownerUserId, 120) || "local";
  const contract = listPredictionContracts(ownerUserId).find((item) => item.id === contractId);
  if (!contract) return { ok: false, reason: "not_eligible" };
  const wrongForOwner =
    contract.status === "verified_hit_ai" || contract.status === "verified_both_miss";
  if (!wrongForOwner || contract.reviewStatus !== "confirmed" || contract.integrityValid !== true) {
    return { ok: false, reason: "not_eligible" };
  }

  const now = new Date().toISOString();
  const record = {
    contractId,
    stages,
    note,
    createdAt: now,
  };
  const payload = JSON.stringify(record);
  const integrityHash = postmortemIntegrityHash(record);

  const db = openDatabase();
  try {
    db.prepare(
      `INSERT INTO error_attributions (
        contract_id, owner_user_id, stages, note, payload, integrity_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(contractId, ownerUserId, JSON.stringify(stages), note, payload, integrityHash, now);
    return { ok: true, record: { ...record, integrityValid: true } };
  } catch (error: any) {
    if (String(error?.message || error).includes("UNIQUE")) {
      return { ok: false, reason: "already_recorded" };
    }
    throw error;
  } finally {
    db.close();
  }
}

export function listPostmortems(ownerUserId?: string, includeAll = false): PostmortemView[] {
  const db = openDatabase();
  try {
    const rows = db.prepare(
      `SELECT contract_id, payload, integrity_hash, created_at
       FROM error_attributions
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
      const stages = Array.isArray(payload.stages)
        ? payload.stages.filter((stage: string) => POSTMORTEM_STAGE_MAP.has(stage as PostmortemStage))
        : [];
      return {
        contractId: String(row.contract_id),
        stages: stages as PostmortemStage[],
        note: String(payload.note || "").slice(0, 500),
        createdAt: String(row.created_at),
        integrityValid: postmortemIntegrityHash(payload) === String(row.integrity_hash),
      };
    });
  } finally {
    db.close();
  }
}

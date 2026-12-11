import crypto from "node:crypto";
import { openDatabase } from "./connection";
import { listPredictionContracts } from "./predictions";
import { AAR_MIN_NOTE, isAarEligible, isAarSurprise, type AarRecord, type AarSurprise } from "../../utils/aar";

/**
 * AAR 复盘卡（行动后复盘）。
 *
 * 对每一条已结算且有结果的契约开放：记下当时的预期落差（一致 / 更好 / 更差）、
 * 为什么有这个差异、下次保持什么、改进什么。一条契约一条记录，写一次不可修改。
 * 与判错复盘不同，AAR 不要求双人确认，也不要求判错——它是每次"行动"之后的例行复盘。
 */

export interface AarInput {
  contractId: string;
  ownerUserId?: string;
  surprise?: string;
  why?: string;
  keep?: string;
  improve?: string;
}

export type AarRecordResult =
  | { ok: true; record: AarRecord }
  | { ok: false; reason: "invalid" | "not_eligible" | "already_recorded" };

function aarIntegrityHash(payload: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function clampText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

export function recordAar(input: AarInput): AarRecordResult {
  const contractId = clampText(input.contractId, 200);
  if (!contractId) return { ok: false, reason: "invalid" };
  if (!isAarSurprise(input.surprise)) return { ok: false, reason: "invalid" };
  const surprise = input.surprise;
  const why = clampText(input.why, 500);
  const keep = clampText(input.keep, 300);
  const improve = clampText(input.improve, 300);
  if (why.length < AAR_MIN_NOTE || keep.length < AAR_MIN_NOTE || improve.length < AAR_MIN_NOTE) {
    // 四问都要有产出：没有"为什么"和"下次怎么改"的复盘不算复盘。
    return { ok: false, reason: "invalid" };
  }

  const ownerUserId = clampText(input.ownerUserId, 120) || "local";
  const contract = listPredictionContracts(ownerUserId).find((item) => item.id === contractId);
  if (!contract || !isAarEligible(contract as any)) return { ok: false, reason: "not_eligible" };

  const now = new Date().toISOString();
  const record = {
    contractId,
    surprise,
    why,
    keep,
    improve,
    createdAt: now,
  };
  const payload = JSON.stringify(record);
  const integrityHash = aarIntegrityHash(record);

  const db = openDatabase();
  try {
    db.prepare(
      `INSERT INTO after_action_reviews (
        contract_id, owner_user_id, surprise, why, keep, improve, payload, integrity_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      contractId,
      ownerUserId,
      record.surprise,
      why,
      keep,
      improve,
      payload,
      integrityHash,
      now,
    );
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

export function listAars(ownerUserId?: string, includeAll = false): AarRecord[] {
  const db = openDatabase();
  try {
    const rows = db.prepare(
      `SELECT contract_id, surprise, why, keep, improve, payload, integrity_hash, created_at
       FROM after_action_reviews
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
      const surprise = isAarSurprise(payload.surprise)
        ? (payload.surprise as AarSurprise)
        : isAarSurprise(row.surprise)
          ? (row.surprise as AarSurprise)
          : "as_expected";
      return {
        contractId: String(row.contract_id),
        surprise,
        why: String(payload.why || "").slice(0, 500),
        keep: String(payload.keep || "").slice(0, 300),
        improve: String(payload.improve || "").slice(0, 300),
        createdAt: String(row.created_at),
        integrityValid: aarIntegrityHash(payload) === String(row.integrity_hash),
      };
    });
  } finally {
    db.close();
  }
}

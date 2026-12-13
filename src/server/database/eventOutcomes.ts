import crypto from "node:crypto";
import { tierFromLegacyGrade, type EvidenceTier } from "../../shared/judgmentVocabulary";
import { openDatabase } from "./connection";

/**
 * 事件结局的双人盲评（H2 数据）。
 *
 * 规则沿用预测契约的复核口径：同一事件同一复核人只能登记一次；满两条独立判定前，
 * 接口只返回"已有判定"的存在与时间，不返回任何人的结论——盲的是传输，不是界面。
 * 判定一致（或多数一致）才算裁决；分歧进入 disputed，不计入主分析。
 */

export type EventOutcomeVerdict = "confirmed" | "refuted" | "undetermined";
const VERDICTS = new Set<string>(["confirmed", "refuted", "undetermined"]);

export interface EventOutcomeReviewInput {
  eventId: string;
  ownerUserId?: string;
  includeAll?: boolean;
  reviewer: string;
  verdict: EventOutcomeVerdict;
  title?: string;
  basis?: string;
  sourceUrl?: string;
  grade?: EvidenceTier;
  snapshotTiming?: "follow" | "label";
  caliberVersion?: string;
}

export interface EventOutcomeReviewRow {
  reviewer: string;
  verdict?: EventOutcomeVerdict;
  basis?: string;
  sourceUrl?: string;
  createdAt: string;
  integrityValid?: boolean;
}

export interface EventOutcomeGroup {
  eventId: string;
  title: string;
  count: number;
  /** 盲态：还在等第二位复核人，结论不下发。 */
  sealed: boolean;
  status: "pending" | "agreed" | "disputed";
  consensus?: EventOutcomeVerdict;
  grade?: EvidenceTier;
  snapshotTiming?: "follow" | "label";
  caliberVersion?: string;
  reviews: EventOutcomeReviewRow[];
}

function eventOutcomeIntegrityHash(payload: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function clampText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

export function recordEventOutcomeReview(
  input: EventOutcomeReviewInput
):
  | { ok: true; review: Record<string, any> }
  | { ok: false; reason: "invalid" | "reviewer_already_recorded" } {
  const eventId = clampText(input.eventId, 200);
  const reviewer = clampText(input.reviewer, 80);
  const verdict = String(input.verdict || "");
  if (!eventId || reviewer.length < 2 || !VERDICTS.has(verdict)) {
    return { ok: false, reason: "invalid" };
  }
  const now = new Date().toISOString();
  const review = {
    eventId,
    reviewer,
    verdict: verdict as EventOutcomeVerdict,
    title: clampText(input.title, 200),
    basis: clampText(input.basis, 1000),
    sourceUrl: clampText(input.sourceUrl, 2000),
    // 同上：写入前归一到共享证据轴，v1 口径的 strong/medium/weak 不会被原样存下。
    grade: tierFromLegacyGrade(input.grade) ?? undefined,
    snapshotTiming: input.snapshotTiming === "follow" || input.snapshotTiming === "label" ? input.snapshotTiming : undefined,
    caliberVersion: clampText(input.caliberVersion, 40),
    createdAt: now,
  };
  const payload = JSON.stringify(review);
  const integrityHash = eventOutcomeIntegrityHash(review);

  const db = openDatabase();
  try {
    db.prepare(
      `INSERT INTO event_outcome_reviews (
        event_id, owner_user_id, reviewer, verdict, title, basis, source_url,
        grade, snapshot_timing, caliber_version, payload, integrity_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      review.eventId,
      clampText(input.ownerUserId, 120) || "local",
      review.reviewer,
      review.verdict,
      review.title,
      review.basis,
      review.sourceUrl,
      review.grade || null,
      review.snapshotTiming || null,
      review.caliberVersion,
      payload,
      integrityHash,
      now
    );
    return { ok: true, review: { ...review, integrityValid: true } };
  } catch (error: any) {
    if (String(error?.message || error).includes("UNIQUE")) {
      return { ok: false, reason: "reviewer_already_recorded" };
    }
    throw error;
  } finally {
    db.close();
  }
}

/**
 * 按事件聚合判定。未满两条时不返回 verdict / basis（盲态）；
 * 满两条后按多数裁决，任何未被多数覆盖的分歧都记为 disputed。
 */
export function listEventOutcomeGroups(ownerUserId?: string, includeAll = false): EventOutcomeGroup[] {
  const db = openDatabase();
  try {
    const rows = db.prepare(
      `SELECT event_id, reviewer, verdict, title, basis, source_url, grade,
              snapshot_timing, caliber_version, payload, integrity_hash, created_at
       FROM event_outcome_reviews
       ${includeAll ? "" : "WHERE owner_user_id = ?"}
       ORDER BY created_at ASC`
    ).all(...(includeAll ? [] : [String(ownerUserId || "local")])) as any[];

    const byEvent = new Map<string, any[]>();
    rows.forEach((row) => {
      const eventId = String(row.event_id);
      const list = byEvent.get(eventId) || [];
      list.push(row);
      byEvent.set(eventId, list);
    });

    const groups: EventOutcomeGroup[] = [];
    byEvent.forEach((items, eventId) => {
      const parsed = items.map((row) => {
        let payload: Record<string, any> = {};
        try {
          payload = JSON.parse(String(row.payload));
        } catch {
          payload = {};
        }
        return {
          row,
          payload,
          integrityValid: eventOutcomeIntegrityHash(payload) === String(row.integrity_hash),
        };
      });
      const valid = parsed.filter((item) => item.integrityValid);
      const count = valid.length;
      const sealed = count < 2;

      const tally = new Map<string, number>();
      valid.forEach((item) => {
        const verdict = String(item.payload.verdict || item.row.verdict);
        tally.set(verdict, (tally.get(verdict) || 0) + 1);
      });
      let consensus: EventOutcomeVerdict | undefined;
      let status: EventOutcomeGroup["status"] = "pending";
      if (!sealed) {
        const sorted = [...tally.entries()].sort((left, right) => right[1] - left[1]);
        const [topVerdict, topCount] = sorted[0] || ["", 0];
        const secondCount = sorted[1]?.[1] || 0;
        if (topCount >= 2 && topCount > secondCount) {
          consensus = topVerdict as EventOutcomeVerdict;
          status = "agreed";
        } else {
          status = "disputed";
        }
      }

      const first = valid[0];
      groups.push({
        eventId,
        title: clampText(first?.payload?.title || first?.row?.title, 200) || eventId,
        count,
        sealed,
        status,
        ...(consensus ? { consensus } : {}),
        grade: tierFromLegacyGrade(String(first?.payload?.grade || first?.row?.grade)) ?? undefined,
        snapshotTiming: (first?.payload?.snapshotTiming || first?.row?.snapshot_timing) as EventOutcomeGroup["snapshotTiming"],
        caliberVersion: String(first?.payload?.caliberVersion || first?.row?.caliber_version || ""),
        reviews: valid.map((item) => {
          const base: EventOutcomeReviewRow = {
            reviewer: String(item.row.reviewer).slice(0, 80),
            createdAt: String(item.row.created_at),
          };
          if (sealed) return base;
          return {
            ...base,
            verdict: String(item.payload.verdict || item.row.verdict) as EventOutcomeVerdict,
            basis: String(item.payload.basis || item.row.basis || "").slice(0, 1000) || undefined,
            sourceUrl: String(item.payload.sourceUrl || item.row.source_url || "").slice(0, 2000) || undefined,
            integrityValid: true,
          };
        }),
      });
    });

    groups.sort((left, right) => {
      const leftTime = left.reviews[left.reviews.length - 1]?.createdAt || "";
      const rightTime = right.reviews[right.reviews.length - 1]?.createdAt || "";
      return leftTime < rightTime ? 1 : -1;
    });
    return groups;
  } finally {
    db.close();
  }
}

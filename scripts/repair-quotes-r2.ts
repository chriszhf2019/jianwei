import crypto from "node:crypto";
import { openDatabase } from "../src/server/database/connection";
import {
  evaluateQuoteMatch,
  findQuoteContext,
  inspectSource,
} from "../src/server/sourceVerification";

/**
 * 按来源页面原文更正引句（P7 全库核验后残留的 2 条 TechCrunch 改写句）。
 *
 * 只处理明确列出的 evidence id；不批量改写、不调用模型。
 * 旧证据保留并标记 superseded_by，新证据新增；修订记录保存旧引句。
 */

type Repair = {
  evidenceId: string;
  mode: "description" | "paragraph";
  prefix?: string;
};

const REPAIRS: Repair[] = [
  { evidenceId: "evd_wrjd3u", mode: "paragraph", prefix: "Anthropic has priced its long-awaited IPO at $83 per share" },
  { evidenceId: "evd_whjrev", mode: "paragraph", prefix: "At the IPO price, Anthropic is valued at roughly $1.5 trillion" },
];

const APPLY = process.argv.includes("--apply");

function takeParagraphs(paragraphs: string, prefix: string, maxChars = 900): string | null {
  const parts = paragraphs.split(/\n+/).map((item) => item.trim()).filter(Boolean);
  const start = parts.findIndex((item) => item.includes(prefix));
  if (start < 0) return null;
  let out = "";
  for (let i = start; i < parts.length; i += 1) {
    const next = out ? `${out}\n${parts[i]}` : parts[i];
    if (next.length > maxChars && out) break;
    out = next;
    if (out.length >= maxChars) break;
  }
  return out.trim() || null;
}

async function main(): Promise<void> {
  const db = openDatabase();
  const oldRows = new Map<string, any>();
  for (const repair of REPAIRS) {
    const row = db.prepare(`SELECT * FROM evidence WHERE id = ? AND active = 1`).get(repair.evidenceId) as any;
    if (!row) {
      console.log(`skip ${repair.evidenceId}: not an active evidence row`);
      continue;
    }
    oldRows.set(repair.evidenceId, row);
  }
  db.close();

  const results: Array<Record<string, unknown>> = [];
  for (const repair of REPAIRS) {
    const old = oldRows.get(repair.evidenceId);
    if (!old) continue;
    const url = String(old.source_url || "");
    if (!url) {
      results.push({ id: repair.evidenceId, ok: false, reason: "no_source_url" });
      continue;
    }
    const inspected = await inspectSource(url, "");
    if (!inspected.pageText && !inspected.paragraphText && !inspected.description) {
      results.push({ id: repair.evidenceId, ok: false, reason: `fetch_${inspected.status}` });
      continue;
    }
    let layerText = "";
    let candidate = "";
    if (repair.mode === "description") {
      layerText = String(inspected.description || "");
      candidate = layerText.trim();
    } else {
      layerText = String(inspected.paragraphText || "");
      candidate = takeParagraphs(layerText, String(repair.prefix || "")) || "";
    }
    if (candidate && repair.prefix) {
      const at = candidate.indexOf(repair.prefix);
      if (at > 0) candidate = candidate.slice(at);
    }
    if (candidate.length > 320) {
      const cut = candidate.slice(0, 320);
      const lastStop = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf(". "), cut.lastIndexOf("！"), cut.lastIndexOf("？"));
      if (lastStop > 120) {
        candidate = cut.slice(0, lastStop + 1).trim();
      } else {
        const lastSpace = cut.lastIndexOf(" ");
        candidate = (lastSpace > 120 ? cut.slice(0, lastSpace) : cut).trim();
      }
    }
    if (!candidate || candidate.length < 20) {
      results.push({ id: repair.evidenceId, ok: false, reason: "no_candidate" });
      continue;
    }
    const match = evaluateQuoteMatch(layerText, candidate);
    if (match.status !== "verified_quote") {
      results.push({ id: repair.evidenceId, ok: false, reason: `candidate_not_verified:${match.status}` });
      continue;
    }
    const context = findQuoteContext(layerText, candidate);
    const newId = `evd_qr_${crypto
      .createHash("sha1")
      .update(`${repair.evidenceId}|${candidate}`)
      .digest("hex")
      .slice(0, 12)}`;
    results.push({
      id: repair.evidenceId,
      newId,
      ok: true,
      oldQuote: String(old.quote || "").slice(0, 100),
      newQuote: candidate.slice(0, 220),
      layer: repair.mode,
      offset: context?.offset ?? null,
    });
    if (!APPLY) continue;

    const now = new Date().toISOString();
    const payload = JSON.stringify({
      manual: true,
      origin: "quote_repair",
      supersedes: repair.evidenceId,
    });
    const write = openDatabase();
    try {
      write.exec("BEGIN");
      try {
        write
          .prepare(
            `INSERT INTO evidence (
              id, event_id, claim_id, article_id, relation, source_type, source_name,
              source_url, published_at, quote, verification, matched_offset, content_hash,
              independence_group, note, active, payload, created_at, updated_at, superseded_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, NULL)`,
          )
          .run(
            newId,
            old.event_id,
            old.claim_id,
            old.article_id || null,
            old.relation,
            old.source_type,
            old.source_name,
            old.source_url,
            old.published_at,
            candidate,
            "quote_verified",
            context?.offset ?? null,
            inspected.contentHash || null,
            old.independence_group || null,
            `按来源页面原文更正引句（${repair.mode === "description" ? "元描述" : "正文段落"}）；旧引句见修订记录。`,
            payload,
            now,
            now,
          );
        write
          .prepare(
            `UPDATE evidence SET active = 0, superseded_by = ?, updated_at = ?,
              note = COALESCE(note, '') || ' 引文已按原文更正，旧引句保留在修订记录。'
             WHERE id = ?`,
          )
          .run(newId, now, repair.evidenceId);
        write
          .prepare(`INSERT OR IGNORE INTO claim_evidence (claim_id, evidence_id, added_at) VALUES (?, ?, ?)`)
          .run(old.claim_id, newId, now);
        write
          .prepare(
            `INSERT INTO evidence_revisions (
              id, event_id, evidence_id, supersedes_id, field, old_value, new_value, note, actor, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            `rev_qr_${crypto.randomBytes(8).toString("hex")}`,
            old.event_id,
            newId,
            repair.evidenceId,
            "引文",
            String(old.quote || ""),
            candidate,
            "按来源页面原文更正引句；旧引句完整保留。",
            "quote-repair",
            now,
          );
        write
          .prepare(
            `UPDATE claims SET evidence_count = (
               SELECT COUNT(*) FROM claim_evidence ce JOIN evidence e ON e.id = ce.evidence_id
               WHERE ce.claim_id = claims.id AND e.active = 1
             ), updated_at = ? WHERE id = ?`,
          )
          .run(now, old.claim_id);
        write.exec("COMMIT");
      } catch (error) {
        write.exec("ROLLBACK");
        throw error;
      }
    } finally {
      write.close();
    }
  }

  console.log(JSON.stringify({ apply: APPLY, results }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

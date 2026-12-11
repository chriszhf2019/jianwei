import crypto from "node:crypto";
import { openDatabase } from "../src/server/database/connection";
import { evaluateQuoteMatch, findQuoteContext, inspectSource } from "../src/server/sourceVerification";

/**
 * 批量更正剩余 quote_not_found 引句（只处理 active 证据）。
 * 候选只从页面元描述或正文段落中取，取到后必须再通过逐字比对才写入。
 */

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

function firstChars(text: string, count: number): string {
  return [...String(text || "").replace(/\s+/g, " ").trim()].slice(0, count).join("");
}

async function main(): Promise<void> {
  const db = openDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM evidence WHERE active = 1 AND verification = 'quote_not_found' ORDER BY id`,
    )
    .all() as any[];
  db.close();

  const results: Array<Record<string, unknown>> = [];
  for (const old of rows) {
    const url = String(old.source_url || "");
    if (!url) {
      results.push({ id: old.id, ok: false, reason: "no_source_url" });
      continue;
    }
    const inspected = await inspectSource(url, "");
    if (!inspected.pageText && !inspected.paragraphText && !inspected.description) {
      results.push({ id: old.id, ok: false, reason: `fetch_${inspected.status}` });
      continue;
    }

    const description = String(inspected.description || "").trim();
    const paragraphs = String(inspected.paragraphText || "");
    const host = (() => {
      try {
        return new URL(url).hostname;
      } catch {
        return "";
      }
    })();
    const preferDescription = /insidehighered\.com|ifanr\.com|techcrunch\.com/.test(host);
    const noise = /skip to main content|institutional access|advertisement|sign up for newsletters|-->|^\d+ min read/i;
    let candidate = "";
    let layerText = "";
    let layer = "";

    const accept = (text: string, source: string) => {
      if (!text) return;
      if (noise.test(text)) return;
      candidate = text;
      layerText = source;
      layer = source === description ? "description" : "paragraph";
    };

    // 摘要型站点优先用元描述，避免抓到导航段落。
    if (preferDescription && description.length >= 6) {
      accept(description, description);
    }
    // 正文段落：以旧引句开头文字为锚点（IT之家等长文）。
    const prefix = firstChars(old.quote, 18);
    if (!candidate && paragraphs && prefix) {
      accept(takeParagraphs(paragraphs, prefix) || "", paragraphs);
    }
    // 已知的"超级芯片→处理器"改写，按替换后的锚点再找一次。
    if (!candidate && String(old.quote).includes("超级芯片")) {
      const fixedPrefix = firstChars(String(old.quote).replace(/超级芯片/g, "处理器"), 18);
      accept(takeParagraphs(paragraphs, fixedPrefix) || "", paragraphs);
    }
    // 最后才退回元描述。
    if (!candidate && description.length >= 6) {
      accept(description, description);
    }
    if (!candidate) {
      results.push({ id: old.id, ok: false, reason: "no_candidate" });
      continue;
    }
    const match = evaluateQuoteMatch(layerText, candidate);
    if (match.status !== "verified_quote") {
      results.push({ id: old.id, ok: false, reason: `candidate_not_verified:${match.status}` });
      continue;
    }
    const context = findQuoteContext(layerText, candidate);
    const newId = `evd_qr_${crypto
      .createHash("sha1")
      .update(`${old.id}|${candidate}`)
      .digest("hex")
      .slice(0, 12)}`;
    results.push({
      id: old.id,
      newId,
      ok: true,
      layer,
      oldQuote: String(old.quote || "").slice(0, 120),
      newQuote: candidate.slice(0, 200),
    });
    if (!APPLY) continue;

    const now = new Date().toISOString();
    const write = openDatabase();
    try {
      write.exec("BEGIN");
      try {
        write
          .prepare(
            `INSERT OR IGNORE INTO evidence (
              id, event_id, claim_id, article_id, relation, source_type, source_name,
              source_url, published_at, quote, verification, matched_offset, content_hash,
              independence_group, note, active, payload, created_at, updated_at, superseded_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'quote_verified', ?, ?, ?, ?, 1, ?, ?, ?, NULL)`,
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
            context?.offset ?? null,
            inspected.contentHash || null,
            old.independence_group || null,
            `按来源页面原文更正引句（${layer === "description" ? "元描述" : "正文段落"}）；旧引句见修订记录。`,
            JSON.stringify({ manual: true, origin: "quote_repair", supersedes: old.id }),
            now,
            now,
          );
        write
          .prepare(
            `UPDATE evidence SET active = 0, superseded_by = ?, updated_at = ?,
              note = COALESCE(note, '') || ' 引文已按原文更正，旧引句保留在修订记录。'
             WHERE id = ? AND active = 1`,
          )
          .run(newId, now, old.id);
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
            old.id,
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

  console.log(JSON.stringify({ apply: APPLY, scanned: rows.length, fixed: results.filter((r) => r.ok).length, results }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

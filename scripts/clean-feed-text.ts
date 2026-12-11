import crypto from "node:crypto";
import { openDatabase } from "../src/server/database/connection";
import { cleanFeedSummary, decodeHtmlEntities } from "../src/utils/feedText";

/**
 * 清洗历史入库文章的标题/摘要：解码数字 HTML 实体、剔除信源模板垃圾。
 *
 * 背景（3.0 验收第七轮 · 摘要忠实度抽样）：修复前入库的文本里有
 * `Meta&#8217;s`、`and&#8230;` 这类未解码实体，以及 Cloudflare/WordPress/爱范儿/Inside Higher Ed
 * 的模板文字和重复署名被当成摘要展示。
 *
 * 只做确定性清洗，不补写内容；清洗后没有实质内容的摘要置空。
 * 同步更新 payload_hash；对 `verification='paraphrase'` 且引句等于旧摘要的证据，
 * 把引句一并更新为清洗后的摘要（引句本来就是该摘要的转述副本）。
 * 用法：tsx scripts/clean-feed-text.ts [--apply]（默认 dry-run）
 */

const APPLY = process.argv.includes("--apply");

const ENTITY_RE = /&(?:#\d{1,7}|#x[0-9a-f]{1,6}|amp|nbsp|quot|apos|lt|gt);/i;
function decodeStringsDeep(node: any): any {
  if (typeof node === "string") return ENTITY_RE.test(node) ? decodeHtmlEntities(node) : node;
  if (Array.isArray(node)) return node.map(decodeStringsDeep);
  if (node && typeof node === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(node)) out[k] = decodeStringsDeep(v);
    return out;
  }
  return node;
}
const db = openDatabase();
const rows = db
  .prepare(
    `SELECT id, payload, payload_hash,
            json_extract(payload, '$.title') AS title,
            json_extract(payload, '$.summary') AS summary
     FROM articles`
  )
  .all() as any[];

const evidenceUpdate = db.prepare(
  `UPDATE evidence SET quote = ?, updated_at = ? WHERE article_id = ? AND verification = 'paraphrase' AND quote = ?`
);
const evidenceRowCount = db.prepare(
  `SELECT count(*) AS n FROM evidence WHERE article_id = ? AND verification = 'paraphrase' AND quote = ?`
);

let titleChanged = 0;
let summaryChanged = 0;
let summaryCleared = 0;
let articleChanged = 0;
let evidenceQuotes = 0;
const samples: Array<{ id: string; before: string; after: string }> = [];
const clearedSamples: Array<{ id: string; before: string }> = [];
const at = new Date().toISOString();

const update = db.prepare(`UPDATE articles SET payload = ?, payload_hash = ?, updated_at = ? WHERE id = ?`);
const work: Array<{ id: string; payload: string; hash: string; oldSummary: string; newSummary: string }> = [];

for (const row of rows) {
  let parsed: any;
  try {
    parsed = JSON.parse(row.payload);
  } catch {
    continue;
  }
  const oldTitle = String(parsed.title || "");
  const oldSummary = String(parsed.summary || "");
  const newTitle = decodeHtmlEntities(oldTitle).replace(/\s+/g, " ").trim();
  const newSummary = cleanFeedSummary(oldSummary, newTitle);
  // sourceOccurrences 里保留了各信源条目原标题，同样补做实体解码
  const newOccurrences = Array.isArray(parsed.sourceOccurrences)
    ? parsed.sourceOccurrences.map((occ: any) =>
        occ && typeof occ.title === "string"
          ? { ...occ, title: decodeHtmlEntities(occ.title).replace(/\s+/g, " ").trim() }
          : occ
      )
    : undefined;
  const occurrencesChanged =
    Array.isArray(newOccurrences) &&
    newOccurrences.some((occ: any, i: number) => occ?.title !== parsed.sourceOccurrences[i]?.title);
  const oldSubtitle = typeof parsed.subtitle === "string" ? parsed.subtitle : "";
  const newSubtitle = oldSubtitle ? cleanFeedSummary(oldSubtitle, newTitle) : oldSubtitle;
  const beforeDeep = JSON.stringify(parsed);
  parsed.title = newTitle;
  if (newSummary !== oldSummary) parsed.summary = newSummary;
  if (newSubtitle !== oldSubtitle) parsed.subtitle = newSubtitle;
  if (newOccurrences) parsed.sourceOccurrences = newOccurrences;
  parsed = decodeStringsDeep(parsed);
  const deepChanged = JSON.stringify(parsed) !== beforeDeep;
  if (
    newTitle === oldTitle &&
    newSummary === oldSummary &&
    newSubtitle === oldSubtitle &&
    !occurrencesChanged &&
    !deepChanged
  )
    continue;

  if (newTitle !== oldTitle) titleChanged += 1;
  if (newSummary !== oldSummary) {
    summaryChanged += 1;
    if (!newSummary && oldSummary) {
      summaryCleared += 1;
      if (clearedSamples.length < 8) clearedSamples.push({ id: row.id, before: oldSummary.slice(0, 140) });
    }
    if (samples.length < 12 && oldSummary) {
      samples.push({ id: row.id, before: oldSummary.slice(0, 160), after: newSummary.slice(0, 160) });
    }
  }
  // 其余字段（AI 派生摘要 tongsuSummary 等）已在 decodeStringsDeep 中做过实体解码
  const payload = JSON.stringify(parsed);
  work.push({
    id: row.id,
    payload,
    hash: crypto.createHash("sha256").update(payload).digest("hex"),
    oldSummary,
    newSummary,
  });
  articleChanged += 1;
}

for (const item of work) {
  if (item.oldSummary && item.oldSummary !== item.newSummary) {
    evidenceQuotes += Number(evidenceRowCount.get(item.id, item.oldSummary)?.n || 0);
  }
}

console.log(
  `articles=${rows.length} changed=${articleChanged} title=${titleChanged} summary=${summaryChanged} cleared=${summaryCleared} paraphraseQuotes=${evidenceQuotes} apply=${APPLY}`
);
for (const s of samples) console.log(`  ${s.id}\n    - ${s.before}\n    + ${s.after}`);
for (const s of clearedSamples) console.log(`  CLEARED ${s.id}  ${s.before}`);

if (APPLY && work.length > 0) {
  db.exec("BEGIN");
  try {
    for (const item of work) {
      update.run(item.payload, item.hash, at, item.id);
      if (item.oldSummary && item.oldSummary !== item.newSummary) {
        evidenceUpdate.run(item.newSummary, at, item.id, item.oldSummary);
      }
    }
    db.exec("COMMIT");
    console.log("applied");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

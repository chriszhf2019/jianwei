import { openDatabase } from "../src/server/database/connection";
import { normalizeComparable } from "../src/server/sourceVerification";

/**
 * 把“引句其实等于入库摘要”的证据标为 paraphrase（摘要转述）。
 *
 * 背景：无证据链的文章生成证据时，quote 取的是 article.summary || article.title。
 * 摘要由我们的分析流程生成，是转述而非原文语句；把它留在 linked 里等着"逐字核验"，
 * 结果必然大面积 quote_not_found，看起来像 AI 错引，其实是标签错了。
 *
 * 本脚本只做状态与说明的更正，不改 quote、主张或 verdict。
 * 用法：tsx scripts/relabel-paraphrase.ts [--dry-run]
 */

const DRY = process.argv.includes("--dry-run");
const NOTE = "引句为入库摘要的转述，不是原文逐字句；原文是否支持请看来源链接。";
const STATES = ["linked", "unverified", "quote_not_found", "quote_too_short", "blocked"];

const db = openDatabase();
const placeholders = STATES.map(() => "?").join(",");
const rows = db
  .prepare(
    `SELECT e.id, e.quote, e.event_id,
            json_extract(a.payload, '$.summary') AS summary,
            json_extract(a.payload, '$.title') AS title
     FROM evidence e JOIN articles a ON a.id = e.article_id
     WHERE e.active = 1 AND e.verification IN (${placeholders})`
  )
  .all(...STATES) as any[];

let matched = 0;
const byEvent = new Map<string, number>();
const update = db.prepare(
  `UPDATE evidence SET verification = 'paraphrase', note = ?, updated_at = ? WHERE id = ?`
);
const at = new Date().toISOString();
const todo: string[] = [];
for (const row of rows) {
  const quote = normalizeComparable(String(row.quote || ""));
  if (!quote) continue;
  const summary = normalizeComparable(String(row.summary || ""));
  const title = normalizeComparable(String(row.title || ""));
  if (quote === summary) {
    matched += 1;
    todo.push(row.id);
    byEvent.set(row.event_id, (byEvent.get(row.event_id) || 0) + 1);
  } else if (title && quote === title) {
    // 标题本身通常是页面上的原文，交给逐字核验判断；不收进 paraphrase。
  }
}
if (!DRY && todo.length > 0) {
  db.exec("BEGIN");
  try {
    for (const id of todo) update.run(NOTE, at, id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
console.log(
  JSON.stringify(
    {
      ok: true,
      dryRun: DRY,
      scanned: rows.length,
      paraphrase: matched,
      events: byEvent.size,
      updated: DRY ? 0 : todo.length,
    },
    null,
    2
  )
);
db.close();

import { openDatabase } from "../src/server/database/connection";
import { detectEventConflicts, confirmConflict, listEventConflicts } from "../src/server/database/claimConflicts";

/**
 * 案例四能力演练（只在数据库副本上跑）：造一对“文字相同、数字不同、来源不同”的主张，
 * 验证 检测候选 → 人工确认 → 公开接口并列 这条链路真的能用。
 *
 * 生产语料当前 0 条真实冲突（88 个主张对逐一核对过），所以案例四只能这样验证能力，
 * 不能靠生产数据通过。运行前把 corpus.db 复制成 drill.db，传 JIANWEI_DB_FILE。
 * 用法：JIANWEI_DB_FILE=/tmp/drill.db tsx scripts/conflict-drill.ts
 */

const db = openDatabase();
const EVENT_ID = process.env.DRILL_EVENT_ID || "evt_turlyw";
const rows = db
  .prepare(
    `SELECT c.id, c.text, e.source_name, e.independence_group
     FROM claims c LEFT JOIN evidence e ON e.claim_id = c.id AND e.active = 1
     WHERE c.event_id = ? AND c.active = 1 ORDER BY c.id`
  )
  .all(EVENT_ID) as any[];
if (rows.length < 2) {
  console.error(`事件 ${EVENT_ID} 的主张不足 2 条，无法演练`);
  process.exit(1);
}
console.log("事件主张：");
for (const row of rows) console.log(`  ${row.id} [${row.independence_group || row.source_name}] ${row.text}`);

// 把第二条主张改成“和第一条同句、不同数字”，模拟两家媒体报同一件事但数字不一致。
const left = rows[0];
const right = rows[1];
// 只改“数值主体”（带万/亿单位的数），日期里的数字不动，保证骨架一致、差异只在数值。
const conflictText = String(left.text).replace(/(\d+)(?=(?:\.\d+)?\s*[万亿])/, (m) => String(Number(m) + 100));
db.prepare(`UPDATE claims SET text = ?, updated_at = ? WHERE id = ?`).run(
  conflictText,
  new Date().toISOString(),
  String(right.id)
);
db.prepare(`UPDATE evidence SET quote = ?, updated_at = ? WHERE claim_id = ? AND active = 1`).run(
  conflictText,
  new Date().toISOString(),
  String(right.id)
);
console.log(`\n已把 ${right.id} 的文本改为：${conflictText}`);

const detected = detectEventConflicts(EVENT_ID);
console.log(`\n检测：candidates=${detected.candidates.length} created=${detected.created}`);
for (const candidate of detected.candidates) {
  console.log(`  ${candidate.field}: ${candidate.leftValue} vs ${candidate.rightValue} — ${candidate.reason}`);
}
if (!detected.candidates.length) {
  console.error("未检出候选，演练失败");
  process.exit(1);
}

const conflictsBefore = listEventConflicts(EVENT_ID);
console.log(`\n确认前 status=${conflictsBefore.map((c) => c.status).join(",") || "无"}`);
const target = conflictsBefore[0];
if (!target) {
  console.error("候选未落库");
  process.exit(1);
}
const confirmed = confirmConflict(target.id, "drill");
console.log(`确认 ${target.id} → ${confirmed ? "confirmed" : "失败"}`);

const conflictsAfter = listEventConflicts(EVENT_ID);
for (const conflict of conflictsAfter) {
  console.log(
    `\n并列冲突 ${conflict.id} status=${conflict.status}\n  左：${conflict.leftClaimText}\n      ${conflict.leftQuote || ""}（${conflict.leftSourceName}）\n  右：${conflict.rightClaimText}\n      ${conflict.rightQuote || ""}（${conflict.rightSourceName}）`
  );
}
// 公开接口给页面用的正是这两个字段：conflicts + contestedClaimIds（见 eventPublicRoutes）。
const contestedClaimIds = conflictsAfter
  .filter((conflict) => conflict.status === "confirmed")
  .flatMap((conflict) => [conflict.leftClaimId, conflict.rightClaimId]);
console.log(`\ncontestedClaimIds=${[...new Set(contestedClaimIds)].join(",")}`);

console.log("\n完成（副本库；生产库未改动）");

#!/usr/bin/env npx tsx
/**
 * 一次性回填：把被旧规则误判为"消失"的事件按新的生命周期重新标出来。
 *
 * 为什么需要（2026-12-14 生产实测）：旧 `persistEventSnapshots` 把"本轮没派生出这个事件"
 * 一律写成 `retire reason=not_in_snapshot`。而派生每轮只吃窗口内最新 3,000 篇，
 * 线上 14 天内有 8,857 篇 —— 截断深度约 5 天。结果库内 13,115 个退役事件里
 * **13,085 个（99.8%）成员文章一篇都没删**，真正因文章删除而退役的只有 30 个。
 * 事件库因此不可能有超过 5 天的生命周期。
 *
 * 新规则（src/server/database/events.ts）：成员还在库里 → 只标 `state='dormant'`，
 * 不退役；成员被删 → `articles_gone`；静默超过保留上限 → `aged_out`。
 * 本脚本把历史行按同一套判据过一遍，不引入新口径。
 *
 * 用法：
 *   npx tsx scripts/reactivate-lapsed-events.ts                # 只报数，不写库（默认）
 *   npx tsx scripts/reactivate-lapsed-events.ts --apply         # 真正回填
 *   JIANWEI_DB_FILE=/path/corpus.db npx tsx scripts/reactivate-lapsed-events.ts --limit 500
 *
 * 安全：默认 dry；写入按批事务，每批之间让出锁（线上服务在跑，不能长时间占着库）。
 */
import { openDatabase, databaseFile } from "../src/server/database/connection";
import { EVENT_DORMANT_AFTER_DAYS, EVENT_RETIRE_AFTER_DAYS } from "../src/server/database/events";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const limitArg = args.indexOf("--limit");
const LIMIT = limitArg >= 0 ? Math.max(1, Number(args[limitArg + 1]) || 0) : Infinity;
const BATCH_MS = 1500; // 每批持锁上限，给在线请求让路

const DAY_MS = 24 * 60 * 60 * 1000;
const file = databaseFile();
console.log(`[lifecycle] 目标库 ${file} · 模式 ${APPLY ? "写入" : "只报数（dry）"}`);
console.log(
  `[lifecycle] 判据：静默 ≥${EVENT_DORMANT_AFTER_DAYS} 天标 dormant；≥${EVENT_RETIRE_AFTER_DAYS} 天保持退役`
);

const db = openDatabase();
try {
  db.exec("PRAGMA busy_timeout = 8000");
  const tally = {
    retired: 0,
    reactivateDormant: 0,
    keepRetiredArticlesGone: 0,
    keepRetiredAgedOut: 0,
    reactivated: 0,
  };

  const rows = db
    .prepare(
      `SELECT e.id AS id, e.last_changed_at AS lastChangedAt, e.title AS title,
              (SELECT COUNT(*) FROM event_articles ea
                JOIN articles a ON a.id = ea.article_id
               WHERE ea.event_id = e.id) AS survivors
       FROM events e WHERE e.active = 0`
    )
    .all() as Array<{ id: string; lastChangedAt: string; title: string; survivors: number }>;
  tally.retired = rows.length;

  const now = Date.now();
  const decisions: Array<{ id: string; action: "dormant" | "aged_out" | "articles_gone"; at: string }> = [];
  for (const row of rows) {
    const stale = Date.parse(String(row.lastChangedAt || ""));
    const ageDays = Number.isFinite(stale) ? (now - stale) / DAY_MS : Infinity;
    if (!row.survivors) {
      tally.keepRetiredArticlesGone += 1;
      continue;
    }
    if (ageDays > EVENT_RETIRE_AFTER_DAYS) {
      tally.keepRetiredAgedOut += 1;
      decisions.push({ id: row.id, action: "aged_out", at: new Date().toISOString() });
      continue;
    }
    // 成员还在库里、又没超过保留上限：这就是旧规则误退役的那一批。
    // 静默够久的标 dormant；刚退役的也标 dormant —— 回填不给它判"有进展"，
    // 有没有新进展要交给下一轮真实派生写回，脚本不替事件编造进展。
    tally.reactivateDormant += 1;
    decisions.push({ id: row.id, action: "dormant", at: new Date().toISOString() });
    if (decisions.length >= LIMIT) break;
  }

  const toDormant = decisions.filter((d) => d.action === "dormant");
  const toAged = decisions.filter((d) => d.action === "aged_out");
  console.log(
    `[lifecycle] 已退役 ${tally.retired} 个 → 重新标静默 ${toDormant.length} · 判到期 ${toAged.length} · ` +
      `成员已删保持退役 ${tally.keepRetiredArticlesGone}`
  );

  if (!APPLY) {
    console.log("[lifecycle] dry 模式未写库。加 --apply 执行。");
    for (const s of toDormant.slice(0, 5)) {
      const title = String(rows.find((r) => r.id === s.id)?.title || "");
      console.log(`  · ${s.id} ${title.slice(0, 40)}`);
    }
  } else {
  const markDormant = db.prepare(
    `UPDATE events SET active = 1, state = 'dormant', updated_at = ? WHERE id = ? AND active = 0`
  );
  const stampAged = db.prepare(
    `UPDATE events SET updated_at = ? WHERE id = ? AND active = 0`
  );
  const insertEdit = db.prepare(
    `INSERT INTO event_edits (at, event_id, action, actor, detail) VALUES (?, ?, ?, ?, ?)`
  );

  // 分批提交：单事务包全表会把在线请求挡在锁外，线上不能这么干。
  let pending = decisions.slice();
  while (pending.length) {
    const started = Date.now();
    const chunk: typeof pending = [];
    while (pending.length && (chunk.length === 0 || Date.now() - started < BATCH_MS)) {
      chunk.push(pending.shift()!);
    }
    db.exec("BEGIN");
    try {
      for (const item of chunk) {
        if (item.action === "dormant") {
          markDormant.run(item.at, item.id);
          insertEdit.run(
            item.at,
            item.id,
            "lapse",
            "backfill-lifecycle",
            JSON.stringify({ reason: "backfill_out_of_window", days: EVENT_DORMANT_AFTER_DAYS })
          );
          tally.reactivated += 1;
        } else {
          stampAged.run(item.at, item.id);
          insertEdit.run(
            item.at,
            item.id,
            "retire",
            "backfill-lifecycle",
            JSON.stringify({ reason: "aged_out", days: EVENT_RETIRE_AFTER_DAYS })
          );
        }
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  console.log(`[lifecycle] 已回填：重新激活为静默 ${tally.reactivated} 个事件`);
  }
} finally {
  db.close();
}

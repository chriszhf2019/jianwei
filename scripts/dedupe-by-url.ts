import { openDatabase } from "../src/server/database/connection";
import { articleUrlKey, ensureArticleUrlIndex } from "../src/server/articleKeys";

/**
 * 折叠同一原文 URL 的重复入库（3.0 验收 · 观察期数据清理）。
 *
 * 成因：发布重启时旧进程的采集结果还没落盘、新进程已从库里读取语料，
 * 同一篇论文/新闻被两个进程各以新 id 存了一次（2026-11-24 21:15 / 21:18 各 773 篇 arXiv）。
 * 去重规则刻意保守：只在「规范化 URL 相同且标题相同」时判为重复，
 * 保留 first_ingested_at 最早的一行，删除其余行及其地区、检索索引、事件成员链接。
 *
 * 用法：
 *   JIANWEI_DB_FILE=/tmp/drill.db tsx scripts/dedupe-by-url.ts           # 演练
 *   DEDUPE_DRY_RUN=1 JIANWEI_DB_FILE=... tsx scripts/dedupe-by-url.ts    # 只统计不删除
 * 删除后需要重建事件（/api/admin/events/rebuild）让 article_count 等统计回到真实值。
 */

const dryRun = process.env.DEDUPE_DRY_RUN === "1";
const db = openDatabase();
ensureArticleUrlIndex(db);

const rows = db.prepare("SELECT id, payload, first_ingested_at FROM articles").all() as Array<{
  id: string;
  payload: string;
  first_ingested_at: string | null;
}>;

const groups = new Map<string, Array<{ id: string; first: string | null }>>();
for (const row of rows) {
  let key: string | null = null;
  try {
    key = articleUrlKey(JSON.parse(row.payload));
  } catch {
    continue;
  }
  if (!key) continue;
  const list = groups.get(key) || [];
  list.push({ id: row.id, first: row.first_ingested_at });
  groups.set(key, list);
}

const duplicates: string[] = [];
const dupGroups = [...groups.values()].filter((list) => list.length > 1);
for (const list of dupGroups) {
  list.sort((a, b) => String(a.first || "9999").localeCompare(String(b.first || "9999")) || a.id.localeCompare(b.id));
  for (const item of list.slice(1)) duplicates.push(item.id);
}

console.log(
  `articles=${rows.length} dupGroups=${dupGroups.length} duplicateRows=${duplicates.length} dryRun=${dryRun}`
);
if (!duplicates.length || dryRun) {
  process.exit(0);
}

let removed = 0;
db.exec("BEGIN IMMEDIATE");
try {
  const chunk = 400;
  const deleteArticle = db.prepare("DELETE FROM articles WHERE id = ?");
  const deleteRegion = db.prepare("DELETE FROM article_regions WHERE article_id = ?");
  const deleteSearch = db.prepare("DELETE FROM article_search WHERE article_id = ?");
  const deleteMember = db.prepare("DELETE FROM event_articles WHERE article_id = ?");
  for (let i = 0; i < duplicates.length; i += 1) {
    const id = duplicates[i];
    deleteMember.run(id);
    deleteRegion.run(id);
    deleteSearch.run(id);
    const result = deleteArticle.run(id);
    removed += Number(result.changes || 0);
    if (i % chunk === 0) process.stdout.write(`.`);
  }
  process.stdout.write("\n");
  // 归属索引必须跟着清理：键只能指向仍存在的行，否则新写入会并到一个不存在的 id。
  db.exec("DELETE FROM article_urls");
  const insertKey = db.prepare("INSERT OR IGNORE INTO article_urls (url_key, article_id) VALUES (?, ?)");
  const survivors = db.prepare("SELECT id, payload FROM articles").all() as Array<{ id: string; payload: string }>;
  for (const row of survivors) {
    try {
      const key = articleUrlKey(JSON.parse(row.payload));
      if (key) insertKey.run(key, row.id);
    } catch {
      /* 单条损坏数据不阻断索引重建。 */
    }
  }
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
}

const remaining = db.prepare("SELECT count(*) AS n FROM articles").get() as { n: number };
console.log(`removed=${removed} remaining=${remaining.n}`);
console.log("需要重建事件：POST /api/admin/events/rebuild（管理员令牌），使 article_count/独立来源恢复真实值。");

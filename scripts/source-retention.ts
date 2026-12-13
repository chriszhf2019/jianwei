import fs from "node:fs";
import path from "node:path";
import { openDatabase } from "../src/server/database/connection";
import { bumpCorpusFence } from "../src/server/database/corpusFence";
import { articleUrlKey, ensureArticleUrlIndex } from "../src/server/articleKeys";
import { QUALITY_THRESHOLDS } from "../src/shared/corpusQuality";

/**
 * 存量按源均衡（摄入配额/storage 侧的孪生操作）。
 *
 * 摄入端限流只能管住以后的增量，管不了已经压在库里的历史：
 * 生产库实测 6622 篇中 IT之家占 5329 篇（80.5%），首页排序、地区与板块统计、
 * 事件库都偏向同一家媒体，而 `FEED_CLEANUP_MAX_AGE_DAYS=45` 要一个多月才把这批滚掉。
 *
 * 规则刻意保守，且必须可回滚：
 *   - 每个信源只保留最新的 ceiling 条（按 sort_time，不用 first_ingested_at，
 *     因为存档型源会一次带回整批旧文，入库顺序不代表新鲜度）；
 *   - `--window-ceiling` 再对「新近窗口」单独封顶。光按总量封顶治不了偏食：
 *     各源的入库新鲜度不同，2026-12-12 沙箱实测——按 400 条清完历史积压后，
 *     归档口径最大来源 23.1%（达标），近 7 天仍是 IT之家 55.4%（首页照旧刷屏），
 *     因为 IT之家日增 177 篇、其余 12 源合计才 43 篇，留下的 400 条全是最新的。
 *     体检面板按窗口口径判偏食（见 shared/corpusQuality.ts 的 QUALITY_WINDOW_DAYS），
 *     所以要让用户看到的效果真的变好，得压窗口内的条数；
 *   - 删除前把被删条目的完整 payload 逐行归档到 data/archives/，可原样回填；
 *   - 默认只统计不删（dry-run），必须显式 --apply；
 *   - 归属索引 article_urls 必须重建：键只能指向仍存在的行，
 *     否则下一次写入会并到一个不存在的 id（同 scripts/dedupe-by-url.ts 的教训）。
 *
 * 用法：
 *   npx tsx scripts/source-retention.ts                     # 演练，默认上限 400
 *   npx tsx scripts/source-retention.ts --ceiling 600       # 换上限
 *   npx tsx scripts/source-retention.ts --window-ceiling 240  # 近 14 天每源最多 240 条
 *   npx tsx scripts/source-retention.ts --apply             # 真删（会先归档）
 *   JIANWEI_DB_FILE=/tmp/drill.db npx tsx scripts/source-retention.ts --apply
 * 删完要重建事件：起服务后 POST /api/admin/events/rebuild，
 * 让 events / claims / evidence 随语料快照一起退役（persistCorpusEvents 负责级联）。
 */

const argv = process.argv.slice(2);
const apply = argv.includes("--apply");
const sweep = argv.includes("--sweep-orphans");
const ceilingArgIndex = argv.indexOf("--ceiling");
const ceiling = Math.max(
  1,
  ceilingArgIndex >= 0 ? Number(argv[ceilingArgIndex + 1]) || 400 : Number(process.env.RETENTION_CEILING || 400)
);
const windowDaysArgIndex = argv.indexOf("--window-days");
const windowDays = Math.max(
  1,
  windowDaysArgIndex >= 0
    ? Number(argv[windowDaysArgIndex + 1]) || 14
    : Number(process.env.RETENTION_WINDOW_DAYS || 14)
);
const windowCeilingArgIndex = argv.indexOf("--window-ceiling");
/** 0 = 不启用窗口上限，只按总量 ceiling 清理 */
const windowCeiling = Math.max(
  0,
  windowCeilingArgIndex >= 0
    ? Number(argv[windowCeilingArgIndex + 1]) || 0
    : Number(process.env.RETENTION_WINDOW_CEILING || 0)
);

const db = openDatabase();
ensureArticleUrlIndex(db);

const rows = db
  .prepare("SELECT id, source_name, sort_time, payload FROM articles ORDER BY sort_time DESC")
  .all() as Array<{ id: string; source_name: string; sort_time: string; payload: string }>;

if (rows.length === 0) {
  console.log("语料库为空，无需均衡。");
  process.exit(0);
}

const bySource = new Map<string, typeof rows>();
for (const row of rows) {
  const key = row.source_name || "（未标明来源）";
  const list = bySource.get(key) || [];
  list.push(row);
  bySource.set(key, list);
}

const windowCutoffMs = Date.now() - windowDays * 86400000;
const inWindow = (row: { sort_time: string }) => {
  const raw = Number(row.sort_time);
  if (!Number.isFinite(raw) || raw <= 0) return false;
  return (raw > 1e11 ? raw : raw * 1000) >= windowCutoffMs;
};

const doomed: typeof rows = [];
const plan: Array<{ source: string; before: number; after: number; winBefore: number; winAfter: number }> = [];
for (const [source, list] of [...bySource.entries()].sort((a, b) => b[1].length - a[1].length)) {
  // 已按 sort_time 降序，超出上限的即最旧的一批
  const winList = list.filter(inWindow);
  const winKeep = new Set<string>(
    windowCeiling > 0 ? winList.slice(0, windowCeiling).map((row) => row.id) : []
  );
  const totalKeep = new Set(list.slice(0, ceiling).map((row) => row.id));
  let kept = 0;
  let winAfter = 0;
  for (let i = 0; i < list.length; i += 1) {
    const row = list[i];
    // 两道上限取交集：既要在全库最新 ceiling 条之内，也要在窗口最新 windowCeiling 条之内
    const ok = totalKeep.has(row.id) && (windowCeiling === 0 || !inWindow(row) || winKeep.has(row.id));
    if (ok) {
      kept += 1;
      if (inWindow(row)) winAfter += 1;
    } else {
      doomed.push(row);
    }
  }
  plan.push({ source, before: list.length, after: kept, winBefore: winList.length, winAfter });
}

/** 清掉指向已不存在文章的派生行（历史手工清理留下的孤儿）。 */
function sweepOrphans(database: ReturnType<typeof openDatabase>): { members: number; evidence: number } {
  database.exec("BEGIN IMMEDIATE");
  try {
    const members = database
      .prepare(
        `DELETE FROM event_articles WHERE NOT EXISTS (SELECT 1 FROM articles a WHERE a.id = event_articles.article_id)`
      )
      .run();
    const evidence = database
      .prepare(
        `DELETE FROM evidence WHERE article_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM articles a WHERE a.id = evidence.article_id)`
      )
      .run();
    database.exec("COMMIT");
    return { members: Number(members.changes || 0), evidence: Number(evidence.changes || 0) };
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

const total = rows.length;
const remaining = total - doomed.length;
const shares = (before: boolean) => {
  const pick = (item: (typeof plan)[number]) => (before ? item.before : item.after);
  const winPick = (item: (typeof plan)[number]) => (before ? item.winBefore : item.winAfter);
  const sum = plan.reduce((acc, item) => acc + pick(item), 0);
  const winSum = plan.reduce((acc, item) => acc + winPick(item), 0);
  const top = Math.max(0, ...plan.map(pick));
  const winTop = Math.max(0, ...plan.map(winPick));
  const hhi = sum > 0 ? plan.reduce((acc, item) => acc + (pick(item) / sum) ** 2, 0) : 0;
  const winHhi = winSum > 0 ? plan.reduce((acc, item) => acc + (winPick(item) / winSum) ** 2, 0) : 0;
  return {
    topShare: sum > 0 ? top / sum : 0,
    winShare: winSum > 0 ? winTop / winSum : 0,
    top,
    winTop,
    hhi,
    winHhi,
    winSum,
    sources: plan.filter((item) => (before ? item.before : item.after) > 0).length,
    winSources: plan.filter((item) => (before ? item.winBefore : item.winAfter) > 0).length,
  };
};
const scopeBefore = shares(true);
const scopeAfter = shares(false);
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

console.log(
  `\n全库每源上限 ${ceiling} 条` +
    (windowCeiling > 0
      ? ` · 近 ${windowDays} 天每源上限 ${windowCeiling} 条`
      : ` · 未启用新近窗口上限（--window-ceiling）`) +
    ` · 模式 ${apply ? "执行（会先归档）" : "演练（不写库）"}`
);
console.log(`库内 ${total} 篇 · ${scopeBefore.sources} 个信源`);
console.log(
  `归档口径　最大来源 ${pct(scopeBefore.topShare)} → ${pct(scopeAfter.topShare)} · HHI ${scopeBefore.hhi.toFixed(3)} → ${scopeAfter.hhi.toFixed(3)}\n` +
    `窗口口径　近 ${windowDays} 天 ${scopeBefore.winSum} → ${scopeAfter.winSum} 篇 · 最大来源 ${pct(scopeBefore.winShare)} → ${pct(scopeAfter.winShare)} · ` +
    `HHI ${scopeBefore.winHhi.toFixed(3)} → ${scopeAfter.winHhi.toFixed(3)} · 信源 ${scopeBefore.winSources} → ${scopeAfter.winSources}`
);
console.log(`留 ${remaining} 篇 · 删 ${doomed.length} 篇\n`);
for (const item of plan.slice(0, 12)) {
  const diff = item.before - item.after;
  const winDiff = item.winBefore - item.winAfter;
  console.log(
    `  ${item.source.padEnd(24)} 全库 ${String(item.before).padStart(5)} → ${String(item.after).padStart(5)}` +
      `${diff ? `  (-${diff})` : ""}　窗口 ${String(item.winBefore).padStart(4)} → ${String(item.winAfter).padStart(4)}${winDiff ? ` (-${winDiff})` : ""}`
  );
}
if (plan.length > 12) console.log(`  …另有 ${plan.length - 12} 个信源未受影响`);
const target = QUALITY_THRESHOLDS.topSourceShare;
/**
 * 反解达标上限。不能套一次闭式解：窗口上限会同时压到多个头部源，
 * 「其余源的条数」本身随上限变化（2026-12-12 演练里 245 → 33.4%，仍超标）。
 * 窗口内某源保留数 = min(该源窗口条数, 上限)，直接对候选上限做单调扫描。
 */
const suggestWindowCeiling = (winCounts: number[], max: number) => {
  const shareAt = (c: number) => {
    const kept = winCounts.map((n) => Math.min(n, c));
    const sum = kept.reduce((a, b) => a + b, 0);
    return sum > 0 ? Math.max(0, ...kept) / sum : 1;
  };
  for (let c = max; c >= 1; c -= 1) {
    if (shareAt(c) <= target) return { ceiling: c, share: shareAt(c) };
  }
  return { ceiling: 1, share: shareAt(1) };
};
const winCounts = plan.map((item) => item.winBefore);
const suggestion = suggestWindowCeiling(winCounts, Math.min(windowCeiling || ceiling, ceiling));
if (scopeAfter.winShare > target) {
  console.log(
    `\n提示：按当前参数清理后，近 ${windowDays} 天窗口仍有 ${pct(scopeAfter.winShare)} 来自单一来源` +
      `（目标 ≤${pct(target)}）——首页看到的还是它在刷屏。\n` +
      `      窗口内 ${winCounts.filter((n) => n > 0).length} 个信源共 ${winCounts.reduce((a, b) => a + b, 0)} 篇，` +
      `--window-ceiling ${suggestion.ceiling} 可把最大来源降到 ${pct(suggestion.share)}。`
  );
} else if (windowCeiling > 0) {
  console.log(`\n窗口口径已达标：近 ${windowDays} 天最大来源 ${pct(scopeAfter.winShare)} ≤ 目标 ${pct(target)}。`);
}

if (!doomed.length) {
  console.log("\n没有任何信源超过上限。");
  if (sweep) {
    const swept = sweepOrphans(db);
    console.log(`已清扫历史悬挂引用：event_articles -${swept.members} · evidence -${swept.evidence}`);
  }
  process.exit(0);
}
if (!apply) {
  console.log("\n演练结束。确认无误后加 --apply 执行（执行前会自动归档被删条目到 data/archives/）。");
  process.exit(0);
}

const archiveDir = path.join(path.dirname(dbFileOf()), "archives");
fs.mkdirSync(archiveDir, { recursive: true });
const archivePath = path.join(archiveDir, `retention-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
const stream = fs.createWriteStream(archivePath, { encoding: "utf8" });
for (const row of doomed) stream.write(JSON.stringify(row) + "\n");
await new Promise<void>((resolve, reject) => stream.end((error?: Error) => (error ? reject(error) : resolve())));
const archivedBytes = fs.statSync(archivePath).size;
console.log(`\n已归档 ${doomed.length} 条到 ${archivePath}（${(archivedBytes / 1024).toFixed(1)} KB）`);

function dbFileOf(): string {
  return process.env.JIANWEI_DB_FILE || path.join(process.cwd(), "data", "corpus.db");
}

let removed = 0;
db.exec("BEGIN IMMEDIATE");
try {
  const deleteMember = db.prepare("DELETE FROM event_articles WHERE article_id = ?");
  const deleteRegion = db.prepare("DELETE FROM article_regions WHERE article_id = ?");
  const deleteEvidence = db.prepare("DELETE FROM evidence WHERE article_id = ?");
  const deleteArticle = db.prepare("DELETE FROM articles WHERE id = ?");
  const ftsAvailable = (db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='article_search'")
    .get() as any) ?? null;
  const deleteSearch = ftsAvailable ? db.prepare("DELETE FROM article_search WHERE article_id = ?") : null;

  for (let i = 0; i < doomed.length; i += 1) {
    const id = doomed[i].id;
    deleteMember.run(id);
    deleteRegion.run(id);
    deleteEvidence.run(id);
    if (deleteSearch) deleteSearch.run(id);
    const result = deleteArticle.run(id);
    removed += Number(result.changes || 0);
    if (i % 500 === 0) process.stdout.write(".");
  }
  process.stdout.write("\n");

  // 重建 URL 归属索引
  db.exec("DELETE FROM article_urls");
  const insertKey = db.prepare("INSERT OR IGNORE INTO article_urls (url_key, article_id) VALUES (?, ?)");
  const survivors = db.prepare("SELECT id, payload FROM articles").all() as Array<{ id: string; payload: string }>;
  for (const row of survivors) {
    try {
      const key = articleUrlKey(JSON.parse(row.payload));
      if (key) insertKey.run(key, row.id);
    } catch {
      /* 单条损坏数据不阻断索引重建 */
    }
  }
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
}

const after = db.prepare("SELECT count(*) AS n FROM articles").get() as { n: number };
// 推进闸门：让仍在运行的服务在下一次落盘时发现库里已被外部修改，
// 而不是把它内存里的旧语料静默写回来（2026-12-12 实测被回滚过一次）。
const fence = bumpCorpusFence("script:source-retention", Number(after.n));
console.log(
  `闸门已推进到修订 ${fence.revision}（此前 ${fence.revision - 1}）· 运行中的服务将拒绝对外盖写`
);
const dangling = db
  .prepare(
    `SELECT (SELECT COUNT(*) FROM event_articles ea WHERE NOT EXISTS (SELECT 1 FROM articles a WHERE a.id = ea.article_id)) AS members,
            (SELECT COUNT(*) FROM evidence ev WHERE ev.article_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM articles a WHERE a.id = ev.article_id)) AS evidence`
  )
  .get() as { members: number; evidence: number };
console.log(
  `removed=${removed} remaining=${after.n} · 悬挂引用 event_articles=${dangling.members} evidence=${dangling.evidence}`
);
if (sweep) {
  const swept = sweepOrphans(db);
  console.log(`已清扫历史悬挂引用：event_articles -${swept.members} · evidence -${swept.evidence}`);
} else if (dangling.members || dangling.evidence) {
  console.log(`注意：仍有 ${dangling.members}/${dangling.evidence} 条悬挂引用（基线里就存在），加 --sweep-orphans 清掉。`);
}
console.log("下一步：起服务后 POST /api/admin/events/rebuild，让事件/主张/证据随语料快照级联退役。");
console.log(`回滚：把 ${archivePath} 逐行 INSERT 回 articles 并重建 article_urls。`);

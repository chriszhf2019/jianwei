import { openDatabase } from "../src/server/database/connection";
import { buildTopicClusters } from "../src/utils/topicCluster";
import type { NewsArticle } from "../src/types";

/**
 * 聚类守卫的影响面 A/B 测量（只读）。
 *
 * 同一份语料跑两遍 buildTopicClusters：subjectGuard 开 / 关，
 * 逐篇比较每篇文章的簇内伙伴集合，列出所有受影响的簇。
 * 用途：确认“模板相同、主体不同”守卫只拆应拆的，没有误拆同一事件。
 * 用法：tsx scripts/cluster-drill.ts
 */

const db = openDatabase();
const rows = db.prepare(`SELECT id, payload FROM articles ORDER BY sort_time DESC`).all() as any[];
const articles: NewsArticle[] = [];
for (const row of rows) {
  try {
    const payload = JSON.parse(row.payload);
    articles.push({ ...payload, id: String(payload.id || row.id) } as NewsArticle);
  } catch {
    // 跳过损坏行
  }
}
const byId = new Map(articles.map((article) => [article.id, article]));
const titleOf = (id: string) => String(byId.get(id)?.title || id).slice(0, 70);

function membership(guard: boolean): Map<string, string> {
  const clusters = buildTopicClusters(articles, Number.MAX_SAFE_INTEGER, { subjectGuard: guard });
  const out = new Map<string, string>();
  for (const cluster of clusters) {
    const key = cluster.articles.map((a) => a.id).sort().join(",");
    for (const article of cluster.articles) out.set(article.id, key);
  }
  return out;
}

const before = membership(false);
const after = membership(true);
let changed = 0;
const changedKeys = new Set<string>();
for (const [id, key] of before) {
  if (after.get(id) === key) continue;
  changed += 1;
  changedKeys.add(key);
  const afterKey = after.get(id) || "";
  console.log(`\nCHANGED ${id} ${titleOf(id)}`);
  console.log(`  before: ${key.split(",").map(titleOf).join(" || ")}`);
  console.log(`  after : ${afterKey.split(",").map(titleOf).join(" || ")}`);
}
console.log(`\narticles=${articles.length} changedArticles=${changed} affectedOldClusters=${changedKeys.size}`);

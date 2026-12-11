import type { DatabaseSync } from "node:sqlite";
import { canonicalFeedUrl } from "./feeds";

/**
 * 文章原文键：规范化 URL + 规范化标题。
 *
 * 用途是把「同一篇原文」钉死到一个 article id 上，供写库时做幂等判断。
 * 3.0 验收观察期发现：发布重启时旧进程的采集结果还没落盘、新进程已从库里
 * 读语料，同一篇被两个进程各以新 id（`feed-${Date.now()}-${index}`）存了一份。
 * 只按 id 做 upsert 挡不住这种重复，必须在事务里按原文键查一次归属。
 *
 * 标题规范化刻意与 scripts/dedupe-by-url.ts 保持一致（小写、去掉非字母数字与汉字），
 * 两边算出的键可以直接互认。
 */
export function canonicalArticleTitle(value: unknown): string {
  return String(value || "")
    .toLowerCase()
    .replace(/[^0-9a-z一-鿿]+/g, "");
}

/** 返回 null 表示缺 URL 或缺标题，无法参与幂等判断。 */
export function articleUrlKey(article: { sourceUrl?: unknown; title?: unknown } | null | undefined): string | null {
  const url = canonicalFeedUrl(String(article?.sourceUrl || ""));
  const title = canonicalArticleTitle(article?.title);
  if (!url || !title) return null;
  return `${url}\u0000${title}`;
}

/**
 * 建表并从现有 articles 回填归属（只在表为空时执行，重复调用是安全的）。
 * 表为空且库里有文章 = 老库首次升级；回填一次约 13k 行，之后每次写库只查索引。
 */
export function ensureArticleUrlIndex(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS article_urls (
      url_key TEXT PRIMARY KEY,
      article_id TEXT NOT NULL
    );
  `);
  const indexed = db.prepare("SELECT COUNT(*) AS n FROM article_urls").get() as { n?: number };
  if (Number(indexed?.n || 0) > 0) return;
  const articles = db.prepare("SELECT COUNT(*) AS n FROM articles").get() as { n?: number };
  if (Number(articles?.n || 0) === 0) return;
  const rows = db.prepare("SELECT id, payload FROM articles").all() as Array<{ id: string; payload: string }>;
  const insert = db.prepare("INSERT OR IGNORE INTO article_urls (url_key, article_id) VALUES (?, ?)");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of rows) {
      try {
        const key = articleUrlKey(JSON.parse(row.payload));
        if (key) insert.run(key, row.id);
      } catch {
        /* 单条损坏数据不阻断回填。 */
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

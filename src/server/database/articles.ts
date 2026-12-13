import fs from "node:fs";
import crypto from "node:crypto";
import { parseArticleDate } from "../../utils/articleTime";
import { NO_PERSIST } from "../settings";
import { databaseFile, openDatabase, articleSearchEnabled } from "./connection";
import { articleUrlKey, ensureArticleUrlIndex } from "../articleKeys";

// 原文归属索引只在每个进程首次写库时初始化/装载一次；
// 之后写库遇到「库里还没有的新 id」才查一次，正常更新不增加查询。
let urlIndexReady = false;
let knownArticleIds: Set<string> | null = null;

function articleSearchBody(article: any): string {
  return [
    article?.title || "",
    article?.subtitle || "",
    article?.summary || "",
    ...(Array.isArray(article?.tags) ? article.tags : []),
  ].join(" ");
}

function articleSortTime(article: any): number {
  const raw = article?.publishedAt || article?.sourceDate || article?.date;
  return parseArticleDate(raw) ?? 0;
}


/** 返回 null 表示数据库尚未初始化，区别于“已初始化但内容为空”。 */
export function loadArticlesFromDatabase(): any[] | null {
  if (!fs.existsSync(databaseFile())) return null;
  const db = openDatabase();
  try {
    const rows = db.prepare("SELECT payload FROM articles ORDER BY sort_time DESC").all() as Array<{ payload: string }>;
    return rows.flatMap((row) => {
      try {
        return [JSON.parse(row.payload)];
      } catch {
        return [];
      }
    });
  } finally {
    db.close();
  }
}

/**
 * 列表页瘦身（2026-12-13，生产补正文之后必须做）。
 *
 * 正文此前一直是空的，所以 /api/corpus 一页 500 条只有 1.8MB；补完正文后实测
 * **3.37MB / 页、单页含 203 万字正文**。移动端、小程序与浏览器缓存都不该为此买单，
 * 而列表侧的派生逻辑其实只需要两样东西：能不能抽到逐字句、有没有正文。
 * 所以列表只下发前 LIST_CONTENT_CHARS 字，并附 `contentChars` 记录真实长度——
 * 客户端 `content.length >= 400` 这类判定在截断后依然成立，不会把"有正文"说成"仅摘要"。
 * 全文走 GET /api/article/:id/body 按需取。
 */
export const LIST_CONTENT_CHARS = 1200;

export function slimArticleForList(item: any): any {
  const content = typeof item?.content === "string" ? item.content : "";
  if (!content) return item;
  return {
    ...item,
    content: content.length > LIST_CONTENT_CHARS ? content.slice(0, LIST_CONTENT_CHARS) : content,
    contentChars: content.length,
  };
}

export function queryArticlesPage(input: {
  region?: string;
  q?: string;
  limit: number;
  offset: number;
}): { items: any[]; total: number; filteredTotal: number } | null {
  if (!fs.existsSync(databaseFile())) return null;
  const db = openDatabase();
  try {
    const conditions: string[] = [];
    const params: Array<string | number> = [];
    const region = String(input.region || "").trim();
    const q = String(input.q || "").trim().toLowerCase();
    if (region) {
      conditions.push(`
        EXISTS (
          SELECT 1
          FROM article_regions
          WHERE article_regions.article_id = articles.id
            AND article_regions.region = ?
        )
      `);
      params.push(region);
    }
    const isShortAsciiQuery = q.length > 0 && q.length < 3 && /^[a-z0-9]+$/i.test(q);
    if (q) {
      if (articleSearchEnabled() && q.length >= 3 && !/\s/.test(q)) {
        conditions.push("articles.id IN (SELECT article_id FROM article_search WHERE article_search MATCH ?)");
        params.push(`"${q.replace(/"/g, '""')}"`);
      } else {
        conditions.push(`
          LOWER(
            COALESCE(json_extract(payload, '$.title'), '') || ' ' ||
            COALESCE(json_extract(payload, '$.subtitle'), '') || ' ' ||
            COALESCE(json_extract(payload, '$.summary'), '') || ' ' ||
            COALESCE(json_extract(payload, '$.tags'), '')
          ) LIKE ?
        `);
        params.push(`%${q}%`);
      }
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const totalRow = db.prepare("SELECT COUNT(*) AS count FROM articles").get() as { count?: number };

    if (isShortAsciiQuery) {
      const boundaryRegex = new RegExp(`(?<![a-z0-9])${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "i");
      const candidateRows = db.prepare(`
        SELECT payload
        FROM articles
        ${where}
        ORDER BY sort_time DESC
      `).all(...params) as Array<{ payload: string }>;
      const matched = candidateRows.flatMap((row) => {
        try {
          const item = JSON.parse(row.payload);
          const haystack = [
            item.title || "",
            item.subtitle || "",
            item.summary || "",
            Array.isArray(item.tags) ? item.tags.join(" ") : "",
          ].join(" ");
          return boundaryRegex.test(haystack) ? [item] : [];
        } catch {
          return [];
        }
      });
      return {
        items: matched.slice(input.offset, input.offset + input.limit).map(slimArticleForList),
        total: Number(totalRow?.count || 0),
        filteredTotal: matched.length,
      };
    }

    const filteredRow = db.prepare(`SELECT COUNT(*) AS count FROM articles ${where}`).get(...params) as { count?: number };
    const rows = db.prepare(`
      SELECT payload
      FROM articles
      ${where}
      ORDER BY sort_time DESC
      LIMIT ? OFFSET ?
    `).all(...params, input.limit, input.offset) as Array<{ payload: string }>;
    const items = rows.flatMap((row) => {
      try {
        return [slimArticleForList(JSON.parse(row.payload))];
      } catch {
        return [];
      }
    });
    return {
      items,
      total: Number(totalRow?.count || 0),
      filteredTotal: Number(filteredRow?.count || 0),
    };
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export function persistArticlesToDatabase(articles: any[]): void {
  const db = openDatabase();
  try {
    if (!urlIndexReady) {
      // 回填在事务外执行（表为空且库里有文章时它自己会开一个事务）。
      ensureArticleUrlIndex(db);
      knownArticleIds = new Set(
        (db.prepare("SELECT id FROM articles").all() as Array<{ id: string }>).map((row) => String(row.id))
      );
      urlIndexReady = true;
    }
    if (!knownArticleIds) knownArticleIds = new Set();
    db.exec("BEGIN IMMEDIATE");
    try {
      // 只做写入，不删除“这次没传进来的”文章。
      // 传进来的列表可能只是内存中的可见视图（例如按启用信源过滤后的结果、
      // 或 45 天清理后的结果）；若据此 DELETE，环境差异（缺少 settings.json 导致
      // 信源回退为默认目录、promote 时配置缺失）会整批删掉真实入库的文章，
      // 事件重建随即退役。2026-11-24 迁移演练在副本上复现：一次启动少 5,093 篇文章、
      // 退役 1,316 个事件。数据库保留归档行，界面仍只显示当前视图。
      const upsert = db.prepare(`
        INSERT INTO articles (
          id, sort_time, source_name, published_at, is_external, payload, updated_at,
          payload_hash, first_ingested_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          sort_time = excluded.sort_time,
          source_name = excluded.source_name,
          published_at = excluded.published_at,
          is_external = excluded.is_external,
          payload = excluded.payload,
          updated_at = excluded.updated_at,
          payload_hash = excluded.payload_hash
        WHERE articles.payload_hash IS NULL OR articles.payload_hash != excluded.payload_hash
      `);
      const upsertContentStats = db.prepare(`
        INSERT INTO article_content_stats (
          article_id, payload_hash, content_length, content_basis, has_seven,
          sort_time, source_name, published_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(article_id) DO UPDATE SET
          payload_hash = excluded.payload_hash,
          content_length = excluded.content_length,
          content_basis = excluded.content_basis,
          has_seven = excluded.has_seven,
          sort_time = excluded.sort_time,
          source_name = excluded.source_name,
          published_at = excluded.published_at,
          updated_at = excluded.updated_at
      `);
      const deleteRegions = db.prepare("DELETE FROM article_regions WHERE article_id = ?");
      const insertRegion = db.prepare(
        "INSERT OR IGNORE INTO article_regions (article_id, region) VALUES (?, ?)"
      );
      const ftsEnabled = articleSearchEnabled();
      const deleteSearch = ftsEnabled ? db.prepare("DELETE FROM article_search WHERE article_id = ?") : null;
      const insertSearch = ftsEnabled
        ? db.prepare("INSERT INTO article_search (article_id, body) VALUES (?, ?)")
        : null;
      const now = new Date().toISOString();
      const findKeyOwner = db.prepare("SELECT article_id FROM article_urls WHERE url_key = ?");
      const bindKey = db.prepare("INSERT OR IGNORE INTO article_urls (url_key, article_id) VALUES (?, ?)");
      const unbindKey = db.prepare("DELETE FROM article_urls WHERE url_key = ?");
      const findArticle = db.prepare("SELECT payload FROM articles WHERE id = ?");
      for (const article of articles) {
        let id = String(article?.id || "");
        if (!id) continue;
        if (!knownArticleIds.has(id)) {
          // 新 id：先按「规范化 URL + 标题」确认这篇原文有没有被别的进程先写入。
          const urlKey = articleUrlKey(article);
          if (urlKey) {
            const owner = findKeyOwner.get(urlKey) as { article_id: string } | undefined;
            if (!owner) {
              bindKey.run(urlKey, id);
            } else if (owner.article_id !== id) {
              const survivorRow = findArticle.get(owner.article_id) as { payload: string } | undefined;
              let survivor: any = null;
              if (survivorRow) {
                try {
                  survivor = JSON.parse(survivorRow.payload);
                } catch {
                  survivor = null;
                }
              }
              if (survivor && typeof survivor === "object") {
                // 同一原文已在库（发布重启时新旧进程重叠）：保留已有行及其深度分析，
                // 把内存对象对齐到存活 id，本次及后续写库都落到同一行。
                Object.assign(article, { ...article, ...survivor, id: owner.article_id });
                id = owner.article_id;
              } else {
                // 归属表指向已不存在的行（例如去重脚本清理过）：改绑到当前 id。
                unbindKey.run(urlKey);
                bindKey.run(urlKey, id);
              }
            }
          }
          knownArticleIds.add(id);
        }
        const payload = JSON.stringify(article);
        const payloadHash = crypto.createHash("sha256").update(payload).digest("hex");
        const upsertResult = upsert.run(
          id,
          articleSortTime(article),
          String(article?.sourceName || ""),
          article?.publishedAt ? String(article.publishedAt) : null,
          article?.isExternal === true ? 1 : 0,
          payload,
          now,
          payloadHash,
          now
        );
        // payload 变更时同步正文统计快照，处理状态统计就不必再解析大 payload。
        if (upsertResult.changes > 0) {
          upsertContentStats.run(
            id,
            payloadHash,
            String(article?.content || "").length,
            String(article?.contentBasis || ""),
            article?.sevenElements ? 1 : 0,
            articleSortTime(article),
            String(article?.sourceName || ""),
            article?.publishedAt ? String(article.publishedAt) : null,
            now
          );
        }
        // Payload changes already carry their current regions and search text.
        // Avoid rebuilding both side tables for every unchanged article at boot.
        if (upsertResult.changes > 0) {
          deleteRegions.run(id);
          const regions = new Set<string>(
            (Array.isArray(article?.regionMentions) ? article.regionMentions : [])
              .map((item: any) => String(item?.region || "").trim())
              .filter(Boolean)
          );
          for (const region of regions) insertRegion.run(id, region);
          if (deleteSearch && insertSearch) {
            deleteSearch.run(id);
            insertSearch.run(id, articleSearchBody(article));
          }
        }
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    db.close();
  }
}

export function databaseStats(): {
  file: string;
  articles: number;
  sourceChecks: number;
  aiUsageEvents: number;
  initialized: boolean;
} {
  if (!fs.existsSync(databaseFile())) {
    return { file: databaseFile(), articles: 0, sourceChecks: 0, aiUsageEvents: 0, initialized: false };
  }
  const db = openDatabase();
  try {
    const row = db.prepare("SELECT COUNT(*) AS count FROM articles").get() as { count: number };
    const sourceCheck = db.prepare("SELECT COUNT(*) AS count FROM source_checks").get() as { count: number };
    const aiUsage = db.prepare("SELECT COUNT(*) AS count FROM ai_usage_events").get() as { count: number };
    return {
      file: databaseFile(),
      articles: Number(row?.count || 0),
      sourceChecks: Number(sourceCheck?.count || 0),
      aiUsageEvents: Number(aiUsage?.count || 0),
      initialized: true,
    };
  } finally {
    db.close();
  }
}

/**
 * 取一篇文章的完整正文（列表页只下发前 LIST_CONTENT_CHARS 字，全文按需取）。
 * 库里没有这篇文章时返回 null，由调用方回落到内存语料或 404。
 */
export function getArticleBody(articleId: string): { content: string; chars: number; title: string; sourceUrl: string } | null {
  if (!articleId || !fs.existsSync(databaseFile())) return null;
  const db = openDatabase();
  try {
    const row = db.prepare("SELECT payload FROM articles WHERE id = ?").get(String(articleId)) as { payload?: string } | undefined;
    if (!row?.payload) return null;
    const item = JSON.parse(row.payload);
    const content = typeof item?.content === "string" ? item.content : "";
    return {
      content,
      chars: content.length,
      title: String(item?.title || ""),
      sourceUrl: String(item?.sourceUrl || ""),
    };
  } catch {
    return null;
  } finally {
    db.close();
  }
}

import fs from "node:fs";
import { openDatabase } from "../src/server/database/connection";
import { inferDefaultEntityMentions } from "../src/utils/regionSemantics";
import {
  buildEntityLexicon,
  inferEntityMentionsWithLexicon,
  pickTitleSubject,
  type EntityLexicon,
  type EntitySourceArticle,
} from "../src/utils/entityLexicon";
import { canonicalEntityName } from "../src/utils/entityGraph";
import { ensureEntityTables, recountAllEntities, syncEventEntities } from "../src/server/database/entities";

/**
 * 事件实体覆盖率回填（P2 第二阶段，确定性，不调用模型）。
 *
 * 背景：persistEventSnapshots 只在事件“有变化”时重写 payload，
 * 存量事件的 entities/subject 因此大面积为空（线上活跃事件只有约 6%）。
 * 这里按落库同一套规则（次数降序、名字升序、前 8 个）从成员文章重算一次：
 *   已标注文章用 entityMentions；未标注的用「静态常见主体 + 实体词典 + 标题主体前缀」。
 * 只补 payload 的 subject/entities/sources，不动事件状态、时间、成员。
 * 随后按 payload 全量重建 entities / entity_mentions 两张索引表。
 *
 * 用法：
 *   JIANWEI_DB_FILE=... node dist/backfill-entities.cjs
 *   BACKFILL_DRY_RUN=1 ...            # 只统计，不写库
 *   BACKFILL_BACKUP=/path/x.jsonl ... # 改前导出旧 payload
 */

const dryRun = process.env.BACKFILL_DRY_RUN === "1";
const db = openDatabase();
db.exec("PRAGMA busy_timeout = 15000");
const nowIso = new Date().toISOString();

function safeJsonArray(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// 1. 全库文章的最小字段（json_extract，避免把整篇 payload 读进内存）
const articleRows = db
  .prepare(
    `SELECT id,
       json_extract(payload, '$.entityMentions') AS mentions,
       json_extract(payload, '$.dehydratedItems.coreEntity') AS core,
       json_extract(payload, '$.sevenElements.who') AS who,
       json_extract(payload, '$.title') AS title,
       json_extract(payload, '$.summary') AS summary,
       json_extract(payload, '$.sourceName') AS sourceName
     FROM articles`,
  )
  .all() as any[];

const lexicon: EntityLexicon = buildEntityLexicon(
  articleRows.map((row) => ({
    entityMentions: safeJsonArray(row.mentions),
    dehydratedItems: { coreEntity: String(row.core || "") },
    sevenElements: { who: String(row.who || "") },
  })),
);

const articleFacets = new Map<string, { names: string[]; sourceName: string; title: string; hadEntities: boolean }>();
for (const row of articleRows) {
  const mentions = safeJsonArray(row.mentions);
  const article: EntitySourceArticle = {
    title: String(row.title || ""),
    summary: String(row.summary || ""),
    sourceName: String(row.sourceName || ""),
    entityMentions: mentions,
    dehydratedItems: { coreEntity: String(row.core || "") },
    sevenElements: { who: String(row.who || "") },
  };
  const used = mentions.length > 0
    ? mentions
    : inferEntityMentionsWithLexicon(article, lexicon, (item) => inferDefaultEntityMentions(item as any));
  const names = used
    .map((mention: any) => canonicalEntityName(String(mention?.name || "")))
    .filter((name) => name && name.length >= 2);
  articleFacets.set(String(row.id), {
    names,
    sourceName: article.sourceName || "",
    title: article.title || "",
    hadEntities: names.length > 0,
  });
}

// 2. 事件成员
const membership = new Map<string, string[]>();
for (const row of db.prepare(`SELECT event_id, article_id FROM event_articles`).all() as any[]) {
  const list = membership.get(String(row.event_id)) || [];
  list.push(String(row.article_id));
  membership.set(String(row.event_id), list);
}

const events = db
  .prepare(`SELECT id, active, first_seen_at, payload FROM events`)
  .all() as any[];

// 3. 逐事件重算
const updates: Array<{ id: string; payload: string; subject: string; entities: string[] }> = [];
const updatedById = new Map<string, { subject: string; entities: string[] }>();
const backupLines: string[] = [];
let activeTotal = 0;
let activeBefore = 0;
let activeAfter = 0;
let changed = 0;
let noEntities = 0;
let articleCovered = 0;
const newSamples: Array<{ title: string; entities: string[] }> = [];
const titles = new Map<string, string>(
  (db.prepare(`SELECT id, title FROM events`).all() as any[]).map((row) => [String(row.id), String(row.title || "")]),
);

for (const row of events) {
  const id = String(row.id);
  const isActive = Number(row.active) === 1;
  let payload: Record<string, any> = {};
  try {
    const parsed = JSON.parse(String(row.payload || "{}"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed;
  } catch {
    payload = {};
  }
  const before = Array.isArray(payload.entities) ? payload.entities.map(String) : [];
  const counts = new Map<string, number>();
  const sources: string[] = [];
  for (const articleId of membership.get(id) || []) {
    const facet = articleFacets.get(articleId);
    if (!facet) continue;
    for (const name of facet.names) counts.set(name, (counts.get(name) || 0) + 1);
    if (facet.sourceName && !sources.includes(facet.sourceName)) sources.push(facet.sourceName);
  }
  const entities = [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 8)
    .map(([name]) => name);
  const titleText = `${titles.get(id) || ""} ${(membership.get(id) || [])
    .map((articleId) => articleFacets.get(articleId)?.title || "")
    .join(" ")}`;
  const subject = pickTitleSubject(entities, titleText);
  if (isActive) {
    activeTotal += 1;
    if (before.length > 0) activeBefore += 1;
    if (entities.length > 0) activeAfter += 1;
    if (entities.length === 0) noEntities += 1;
  }
  const next = {
    ...payload,
    subject,
    entities,
    sources: sources.slice(0, 20),
  };
  const after = JSON.stringify(next);
  if (after === JSON.stringify(payload)) continue;
  changed += 1;
  updates.push({ id, payload: after, subject, entities });
  updatedById.set(id, { subject, entities });
  if (process.env.BACKFILL_BACKUP) backupLines.push(JSON.stringify({ id, payload }));
  if (isActive && before.length === 0 && entities.length > 0 && newSamples.length < 12) {
    newSamples.push({ title: titles.get(id) || "", entities: entities.slice(0, 4) });
  }
}

for (const facet of articleFacets.values()) if (facet.hadEntities) articleCovered += 1;

// 4. 写库
if (!dryRun) {
  ensureEntityTables(db);
  db.exec("BEGIN IMMEDIATE");
  try {
    const update = db.prepare(`UPDATE events SET payload = ? WHERE id = ?`);
    for (const item of updates) update.run(item.payload, item.id);
    // 索引表按新 payload 全量重建（先清空，再逐事件同步）
    db.exec(`DELETE FROM entity_mentions; DELETE FROM entities;`);
    for (const row of events) {
      const id = String(row.id);
      const updated = updatedById.get(id);
      let subject = updated?.subject || "";
      let entities = updated?.entities || [];
      if (!updated) {
        let payload: Record<string, any> = {};
        try {
          payload = JSON.parse(String(row.payload || "{}"));
        } catch {
          payload = {};
        }
        subject = String(payload.subject || "");
        entities = Array.isArray(payload.entities) ? payload.entities.map(String) : [];
      }
      syncEventEntities(db, id, subject, entities, String(row.first_seen_at || ""), nowIso, {
        recount: false,
      });
    }
    recountAllEntities(db, nowIso);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

if (process.env.BACKFILL_BACKUP && backupLines.length) {
  fs.writeFileSync(process.env.BACKFILL_BACKUP, `${backupLines.join("\n")}\n`);
}

console.log(
  JSON.stringify(
    {
      dryRun,
      lexiconTerms: lexicon.terms.length,
      articles: articleRows.length,
      articlesWithEntities: articleCovered,
      events: events.length,
      activeEvents: activeTotal,
      activeWithEntitiesBefore: activeBefore,
      activeWithEntitiesAfter: activeAfter,
      activeWithoutEntitiesAfter: noEntities,
      changed,
      samples: newSamples,
    },
    null,
    2,
  ),
);
db.close();

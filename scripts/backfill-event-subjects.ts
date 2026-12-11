import fs from "node:fs";
import { openDatabase } from "../src/server/database/connection";
import { canonicalEntityName } from "../src/utils/entityGraph";
import { inferDefaultEntityMentions } from "../src/utils/regionSemantics";

/**
 * 回填事件 payload 里的主体 / 实体 / 来源（3.0 增量 · 事件中心）。
 *
 * 背景：persistEventSnapshots 只在事件“有变化”时重写 payload，
 * 存量事件（state=stable 且成员未变）的 payload 里没有 subject/entities/sources，
 * 「事件主体」与「相关事件」因此几乎全空。这里从 event_articles 成员文章的
 * entityMentions 与 sourceName 按落库时的同一规则（次数降序、名字升序、前 8 个）
 * 重算一次，只补这三个键，其余 payload 原样保留；不调用模型、不改事件状态与时间。
 *
 * 用法：
 *   JIANWEI_DB_FILE=... tsx scripts/backfill-event-subjects.ts
 *   BACKFILL_DRY_RUN=1 ... tsx scripts/backfill-event-subjects.ts   # 只统计
 *   BACKFILL_BACKUP=/path/events-payload-backup.jsonl ...           # 改前先导出旧 payload
 */

const dryRun = process.env.BACKFILL_DRY_RUN === "1";
const db = openDatabase();

interface ArticleFacet {
  entities: string[];
  sourceName: string;
}

const articleFacets = new Map<string, ArticleFacet>();
for (const row of db.prepare("SELECT id, payload FROM articles").all() as any[]) {
  let payload: any = {};
  try {
    payload = JSON.parse(String(row.payload || "{}"));
  } catch {
    continue;
  }
  const entities: string[] = [];
  const mentions = Array.isArray(payload.entityMentions) && payload.entityMentions.length > 0
    ? payload.entityMentions
    : inferDefaultEntityMentions(payload);
  for (const mention of mentions) {
    const name = canonicalEntityName(String((mention as any)?.name || ""));
    if (name && name.length >= 2) entities.push(name);
  }
  articleFacets.set(String(row.id), {
    entities,
    sourceName: String(payload.sourceName || ""),
  });
}

const membership = new Map<string, string[]>();
for (const row of db.prepare("SELECT event_id, article_id FROM event_articles").all() as any[]) {
  const list = membership.get(String(row.event_id)) || [];
  list.push(String(row.article_id));
  membership.set(String(row.event_id), list);
}

const events = db.prepare("SELECT id, payload FROM events").all() as any[];
const backupLines: string[] = [];
let filled = 0;
let skipped = 0;
let withoutEntities = 0;

const update = db.prepare("UPDATE events SET payload = ? WHERE id = ?");
if (!dryRun) db.exec("BEGIN IMMEDIATE");
try {
  for (const row of events) {
    const id = String(row.id);
    let payload: any = {};
    try {
      payload = JSON.parse(String(row.payload || "{}"));
    } catch {
      payload = {};
    }
    const counts = new Map<string, number>();
    const sources: string[] = [];
    for (const articleId of membership.get(id) || []) {
      const facet = articleFacets.get(articleId);
      if (!facet) continue;
      for (const name of facet.entities) counts.set(name, (counts.get(name) || 0) + 1);
      if (facet.sourceName && !sources.includes(facet.sourceName)) sources.push(facet.sourceName);
    }
    const entities = [...counts.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .slice(0, 8)
      .map(([name]) => name);
    if (entities.length === 0) withoutEntities += 1;
    const next = {
      ...payload,
      subject: entities[0] || "",
      entities,
      sources: sources.slice(0, 20),
    };
    const before = JSON.stringify(payload);
    const after = JSON.stringify(next);
    if (before === after) {
      skipped += 1;
      continue;
    }
    filled += 1;
    if (process.env.BACKFILL_BACKUP) backupLines.push(JSON.stringify({ id, payload }));
    if (!dryRun) update.run(after, id);
  }
  if (!dryRun) db.exec("COMMIT");
} catch (error) {
  if (!dryRun) db.exec("ROLLBACK");
  throw error;
}

if (process.env.BACKFILL_BACKUP && backupLines.length) {
  fs.writeFileSync(process.env.BACKFILL_BACKUP, `${backupLines.join("\n")}\n`);
}

console.log(
  `events=${events.length} updated=${filled} unchanged=${skipped} noEntities=${withoutEntities} dryRun=${dryRun}`,
);
db.close();

import type { DatabaseSync } from "node:sqlite";
import { entityIdentity } from "../../utils/entityGraph";

/**
 * P2：实体索引（服务端）。
 *
 * 只从事件快照里已有的 `subject` / `entities` 派生，不调用模型、不新造实体；
 * 名称归并只走 entityGraph 里的明确别名表与大小写归一，不做语义合并。
 * 关系只记“同一事件内的共现”，标为未确认，不当事实。
 */

export interface EventEntityRef {
  id: string;
  name: string;
  role: "subject" | "mentioned";
}

export function eventEntityRefs(subject: string, entities: string[]): EventEntityRef[] {
  const refs = new Map<string, EventEntityRef>();
  const subjectIdentity = entityIdentity(subject);
  if (subjectIdentity) {
    refs.set(subjectIdentity.id, { id: subjectIdentity.id, name: subjectIdentity.name, role: "subject" });
  }
  for (const raw of entities || []) {
    const identity = entityIdentity(raw);
    if (!identity || refs.has(identity.id)) continue;
    refs.set(identity.id, { id: identity.id, name: identity.name, role: "mentioned" });
  }
  return [...refs.values()].slice(0, 24);
}

export function ensureEntityTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS entities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      normalized TEXT NOT NULL DEFAULT '',
      mention_count INTEGER NOT NULL DEFAULT 0,
      first_seen_at TEXT,
      last_seen_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_entities_mention_count ON entities(mention_count DESC);
    CREATE INDEX IF NOT EXISTS idx_entities_normalized ON entities(normalized);
    CREATE TABLE IF NOT EXISTS entity_mentions (
      entity_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'mentioned',
      seen_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      PRIMARY KEY (entity_id, event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_entity_mentions_event ON entity_mentions(event_id);
  `);
}

/** 重算指定实体的提及数、首末出现时间。 */
export function recountEntities(db: DatabaseSync, ids: string[], nowIso: string): void {
  if (ids.length === 0) return;
  const stmt = db.prepare(
    `UPDATE entities SET
       mention_count = (SELECT COUNT(*) FROM entity_mentions m WHERE m.entity_id = entities.id),
       first_seen_at = (SELECT MIN(m.seen_at) FROM entity_mentions m WHERE m.entity_id = entities.id AND m.seen_at <> ''),
       last_seen_at = (SELECT MAX(m.seen_at) FROM entity_mentions m WHERE m.entity_id = entities.id AND m.seen_at <> ''),
       updated_at = ?
     WHERE id = ?`,
  );
  for (const id of ids) stmt.run(nowIso, id);
}

/** 全量重算（迁移回填时用，避免逐事件重算）。 */
export function recountAllEntities(db: DatabaseSync, nowIso: string): void {
  db.prepare(
    `UPDATE entities SET
       mention_count = (SELECT COUNT(*) FROM entity_mentions m WHERE m.entity_id = entities.id),
       first_seen_at = (SELECT MIN(m.seen_at) FROM entity_mentions m WHERE m.entity_id = entities.id AND m.seen_at <> ''),
       last_seen_at = (SELECT MAX(m.seen_at) FROM entity_mentions m WHERE m.entity_id = entities.id AND m.seen_at <> ''),
       updated_at = ?`,
  ).run(nowIso);
}

/** 一个事件的实体提及：先清掉该事件的旧提及，再按当前快照写入。 */
export function syncEventEntities(
  db: DatabaseSync,
  eventId: string,
  subject: string,
  entities: string[],
  seenAt: string,
  nowIso: string,
  options: { recount?: boolean } = {},
): number {
  const refs = eventEntityRefs(subject, entities);
  db.prepare(`DELETE FROM entity_mentions WHERE event_id = ?`).run(eventId);
  if (refs.length === 0) return 0;
  const upsertEntity = db.prepare(
    `INSERT INTO entities (id, name, normalized, mention_count, first_seen_at, last_seen_at, created_at, updated_at)
     VALUES (?, ?, ?, 0, NULL, NULL, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, normalized = excluded.normalized, updated_at = excluded.updated_at`,
  );
  const insertMention = db.prepare(
    `INSERT OR IGNORE INTO entity_mentions (entity_id, event_id, role, seen_at, created_at) VALUES (?, ?, ?, ?, ?)`,
  );
  for (const ref of refs) {
    upsertEntity.run(ref.id, ref.name, ref.name.toLowerCase(), nowIso, nowIso);
    insertMention.run(ref.id, eventId, ref.role, seenAt || "", nowIso);
  }
  if (options.recount !== false) recountEntities(db, refs.map((ref) => ref.id), nowIso);
  return refs.length;
}

export interface EntitySummary {
  id: string;
  name: string;
  mentionCount: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
}

export function listEntities(db: DatabaseSync, query: string, limit: number, offset: number): EntitySummary[] {
  const q = String(query || "").trim();
  const rows = q
    ? (db
        .prepare(
          `SELECT e.id, e.name, e.first_seen_at, e.last_seen_at,
             (SELECT COUNT(*) FROM entity_mentions m JOIN events ev ON ev.id = m.event_id AND ev.active = 1
               WHERE m.entity_id = e.id) AS active_count
           FROM entities e
           WHERE (name LIKE ? OR normalized LIKE ?)
           ORDER BY active_count DESC, name ASC LIMIT ? OFFSET ?`,
        )
        .all(`%${q}%`, `%${q.toLowerCase()}%`, limit, offset) as any[])
    : (db
        .prepare(
          `SELECT e.id, e.name, e.first_seen_at, e.last_seen_at,
             (SELECT COUNT(*) FROM entity_mentions m JOIN events ev ON ev.id = m.event_id AND ev.active = 1
               WHERE m.entity_id = e.id) AS active_count
           FROM entities e
           WHERE (SELECT COUNT(*) FROM entity_mentions m JOIN events ev ON ev.id = m.event_id AND ev.active = 1
                   WHERE m.entity_id = e.id) > 0
           ORDER BY active_count DESC, name ASC LIMIT ? OFFSET ?`,
        )
        .all(limit, offset) as any[]);
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    // 只统计仍有效（未退役）事件的提及，和详情页口径一致
    mentionCount: Number(row.active_count || 0),
    firstSeenAt: row.first_seen_at ? String(row.first_seen_at) : null,
    lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
  }));
}

export interface EntityMentionView {
  eventId: string;
  title: string;
  role: string;
  seenAt: string | null;
  articleCount: number;
  sourceCount: number;
}

export interface EntityRelationEvidence {
  eventId: string;
  title: string;
  seenAt: string | null;
  sourceCount: number;
}

export interface EntityRelationView {
  entityId: string;
  entityName: string;
  coMentionEvents: number;
  /** 未确认：同事件共现，不代表业务关系 */
  status: "candidate";
  evidenceEventIds: string[];
  /** 回链证据：支撑这次共现的事件（最近 3 条），可点回事件库核对原文。 */
  evidence: EntityRelationEvidence[];
}

export function entityDetail(db: DatabaseSync, entityId: string, limit = 60): {
  entity: EntitySummary & { totalMentions: number };
  mentions: EntityMentionView[];
  relations: EntityRelationView[];
  note: string;
} | null {
  const row = db
    .prepare(`SELECT id, name, mention_count, first_seen_at, last_seen_at FROM entities WHERE id = ?`)
    .get(entityId) as any;
  if (!row) return null;
  const mentions = db
    .prepare(
      `SELECT m.event_id, m.role, m.seen_at, e.title, e.article_count, e.source_count
       FROM entity_mentions m JOIN events e ON e.id = m.event_id
       WHERE m.entity_id = ? AND e.active = 1
       ORDER BY m.seen_at DESC, e.updated_at DESC LIMIT ?`,
    )
    .all(entityId, limit) as any[];
  const relations = db
    .prepare(
      `SELECT m2.entity_id, en.name, COUNT(*) AS c, json_group_array(m1.event_id) AS ids
       FROM entity_mentions m1
       JOIN entity_mentions m2 ON m2.event_id = m1.event_id AND m2.entity_id <> m1.entity_id
       JOIN events e ON e.id = m1.event_id AND e.active = 1
       JOIN entities en ON en.id = m2.entity_id
       WHERE m1.entity_id = ?
       GROUP BY m2.entity_id, en.name
       ORDER BY c DESC, en.name ASC LIMIT 10`,
    )
    .all(entityId) as any[];
  const relationEvidence = db.prepare(
    `SELECT m.event_id AS id, e.title, e.source_count, m.seen_at
     FROM entity_mentions m
     JOIN entity_mentions peer ON peer.event_id = m.event_id AND peer.entity_id = ?
     JOIN events e ON e.id = m.event_id AND e.active = 1
     WHERE m.entity_id = ?
     ORDER BY m.seen_at DESC, e.updated_at DESC
     LIMIT 3`,
  );
  let totalMentions = Number(row.mention_count || 0);
  try {
    const total = db
      .prepare(
        `SELECT COUNT(*) AS c FROM entity_mentions m JOIN events e ON e.id = m.event_id
         WHERE m.entity_id = ? AND e.active = 1`,
      )
      .get(entityId) as any;
    totalMentions = Number(total?.c || 0);
  } catch {
    /* 保持缓存值 */
  }
  return {
    entity: {
      id: String(row.id),
      name: String(row.name),
      mentionCount: totalMentions,
      totalMentions,
      firstSeenAt: row.first_seen_at ? String(row.first_seen_at) : null,
      lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
    },
    mentions: mentions.map((m) => ({
      eventId: String(m.event_id),
      title: String(m.title || ""),
      role: String(m.role || "mentioned"),
      seenAt: m.seen_at ? String(m.seen_at) : null,
      articleCount: Number(m.article_count || 0),
      sourceCount: Number(m.source_count || 0),
    })),
    relations: relations.map((r) => {
      let ids: string[] = [];
      try {
        ids = JSON.parse(String(r.ids || "[]"));
      } catch {
        ids = [];
      }
      const evidence = (relationEvidence.all(String(r.entity_id), entityId) as any[])
        .map((item) => ({
          eventId: String(item.id),
          title: String(item.title || ""),
          seenAt: item.seen_at ? String(item.seen_at) : null,
          sourceCount: Number(item.source_count || 0),
        }))
        .slice(0, 3);
      return {
        entityId: String(r.entity_id),
        entityName: String(r.name),
        coMentionEvents: Number(r.c || 0),
        status: "candidate" as const,
        evidenceEventIds: evidence.length > 0 ? evidence.map((item) => item.eventId) : ids.slice(0, 3),
        evidence,
      };
    }),
    note: "关系只表示两个实体出现在同一事件里（共现），未经确认，不当作业务关系或因果结论；每条关系下的证据事件可点开核对原文，提及只统计已入库的事件。",
  };
}

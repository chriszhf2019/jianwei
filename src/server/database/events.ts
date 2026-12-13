import type { NewsArticle } from "../../types";
import { buildEventBundles, type EventBundle } from "../../utils/decisionWorkflow";
import {
  applyEventOverrides,
  buildTimelineEntries,
  countArticlesWithin,
  diffMembership,
  evidenceIndependenceGroup,
  EVENT_PERSIST_MAX_ARTICLES,
  EVENT_PERSIST_WINDOW_DAYS,
  selectRecentArticles,
  type EventOverrideRecord,
} from "../../utils/eventPersistence";
import { canonicalEntityName } from "../../utils/entityGraph";
import { classifyClaimModality, evidenceIndependence } from "../../utils/claimModality";
import {
  summarizeModalityCounts,
  type EventWordingSummary,
  type ModalityCounts,
} from "../../utils/expressionWording";
import { inferDefaultEntityMentions } from "../../utils/regionSemantics";
import {
  buildEntityLexicon,
  inferEntityMentionsWithLexicon,
  pickTitleSubject,
  type EntityLexicon,
  type EntitySourceArticle,
} from "../../utils/entityLexicon";
import type { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { databaseFile, openDatabase } from "./connection";
import { syncEventEntities } from "./entities";
import { listVerifiedQuoteFingerprints } from "./verifiedQuotes";
import { setVerifiedQuoteFingerprints } from "../../shared/verifiedQuoteIndex";
import { NO_PERSIST } from "../settings";

/**
 * 事件快照落库（3.0 P2-1）。
 *
 * 只加表、不改派生：事件仍由既有聚类引擎产生，这里把它变成有稳定 id、
 * 有成员表、有变更留痕的持久化对象。合并/拆分（P2-2）会写入 event_edits，
 * 派生结果重建时不会被静默覆盖——任何成员变化都留一条记录。
 *
 * 成本控制：默认只看最近 14 天、最多 3,000 篇，避免每次采集对全量语料重算。
 */

export { EVENT_PERSIST_MAX_ARTICLES, EVENT_PERSIST_WINDOW_DAYS };

/**
 * 生命周期节奏（2026-12-14）。
 *
 * 派生每轮只吃「窗口内最新 `EVENT_PERSIST_MAX_ARTICLES` 篇」，线上实测这个上限
 * 把 14 天窗口截成了约 5 天（14 天内 8,857 篇 vs 上限 3,000 篇），于是每天都有
 * 700–1,200 个事件被 `reason: not_in_snapshot` 退役 —— 可它们的成员文章一篇都没删，
 * 只是排不进本轮截断。那不是"事件消失"，是"本轮没看到它"。
 *
 * `dormantAfterDays`：成员仍在库、但连续静默这么久 → 标 `state='dormant'`（留存，可被后续进展唤醒）。
 * `retireAfterDays`：静默超过这个上限才真退役（默认与语料保留期 `FEED_CLEANUP_MAX_AGE_DAYS` 对齐）。
 */
const LIFECYCLE_DAY_MS = 24 * 60 * 60 * 1000;
export const EVENT_DORMANT_AFTER_DAYS = Math.max(1, Number(process.env.JIANWEI_EVENT_DORMANT_DAYS || 3));
export const EVENT_RETIRE_AFTER_DAYS = Math.max(
  EVENT_DORMANT_AFTER_DAYS,
  Number(process.env.JIANWEI_EVENT_RETIRE_DAYS || process.env.FEED_CLEANUP_MAX_AGE_DAYS || 45)
);

export interface PersistStats {
  skipped: boolean;
  durationMs: number;
  bundles: number;
  created: number;
  updated: number;
  unchanged: number;
  retired: number;
  /** 本轮新标为静默的事件数（成员仍在库，只是掉出截断窗口） */
  dormant: number;
  /** 因成员文章已从库中删除而退役的事件数（真消失） */
  articlesGone: number;
  /** 因静默超过保留上限而退役的事件数（真到期） */
  agedOut: number;
  /** 窗口内还有多少篇没被截断上限吃进去的文章；>0 说明是"本轮没看到"而不是"事件消失" */
  windowTruncated: number;
  articleAdded: number;
  articleRemoved: number;
  /** P3：主张/证据写入与退役计数（claim 图随事件快照一起落库）。 */
  claims: number;
  evidence: number;
  claimsRetired: number;
  evidenceRetired: number;
  /** P4：时间线条目写入与退役计数。 */
  timeline: number;
  timelineRetired: number;
}

interface DatasetRow {
  articleIds: string[];
  title: string;
  state: string;
}

/**
 * 实体词典按文章数缓存：构建一次要扫全库 15k 篇的少量字段（json_extract），
 * 只在文章数变化或超过 15 分钟时重建，避免每次落库都重扫。
 */
let entityLexiconCache: { count: number; builtAt: number; lexicon: EntityLexicon } | null = null;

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

export function loadEntityLexicon(db: DatabaseSync): EntityLexicon {
  const count = Number((db.prepare(`SELECT COUNT(*) AS c FROM articles`).get() as any)?.c || 0);
  const now = Date.now();
  if (entityLexiconCache && entityLexiconCache.count === count && now - entityLexiconCache.builtAt < 15 * 60 * 1000) {
    return entityLexiconCache.lexicon;
  }
  const rows = db
    .prepare(
      `SELECT
         json_extract(payload, '$.entityMentions') AS mentions,
         json_extract(payload, '$.dehydratedItems.coreEntity') AS core,
         json_extract(payload, '$.sevenElements.who') AS who
       FROM articles`,
    )
    .all() as any[];
  const payloads = rows.map((row) => ({
    entityMentions: safeJsonArray(row.mentions),
    dehydratedItems: { coreEntity: String(row.core || "") },
    sevenElements: { who: String(row.who || "") },
  }));
  const lexicon = buildEntityLexicon(payloads);
  entityLexiconCache = { count, builtAt: now, lexicon };
  return lexicon;
}

/**
 * 把一批事件快照写进 events / event_articles，并记录成员与状态变化。
 * 返回可供验收复算的计数；NO_PERSIST 下不写。
 */
export function persistEventSnapshots(
  bundles: EventBundle[],
  opts: { actor: string; nowIso?: string; inWindowArticles?: number } = { actor: "system" },
): PersistStats {
  const startedAt = Date.now();
  const nowIso = opts.nowIso || new Date().toISOString();
  const stats: PersistStats = {
    skipped: false,
    durationMs: 0,
    bundles: bundles.length,
    created: 0,
    updated: 0,
    unchanged: 0,
    retired: 0,
    dormant: 0,
    articlesGone: 0,
    agedOut: 0,
    windowTruncated: 0,
    articleAdded: 0,
    articleRemoved: 0,
    claims: 0,
    evidence: 0,
    claimsRetired: 0,
    evidenceRetired: 0,
    timeline: 0,
    timelineRetired: 0,
  };
  if (NO_PERSIST) return { ...stats, skipped: true, durationMs: Date.now() - startedAt };
  // 空批次不再整段跳过：静默与到期判定必须继续，否则一旦摄取停摆或语料全部超出窗口，
  // 事件库就冻在活跃态，再也不会往下走生命周期（p4 实测过这个死角）。
  // 但「窗口内明明有文章、却一个事件都没派生出来」属于异常，这一轮不动生命周期，
  // 免得把一次派生故障伪装成几千个事件同时静默。
  if (bundles.length === 0 && (opts.inWindowArticles ?? 0) > 0) {
    return { ...stats, durationMs: Date.now() - startedAt };
  }
  if (!fs.existsSync(databaseFile())) return { ...stats, skipped: true, durationMs: Date.now() - startedAt };

  const db = openDatabase();
  try {
    const existingRows = db
      .prepare(
        `SELECT id, title, state, article_count, first_seen_at, last_changed_at
         FROM events WHERE active = 1`
      )
      .all() as any[];
    const existing = new Map<
      string,
      DatasetRow & { articleCount: number; firstSeenAt: string; lastChangedAt: string }
    >();
    for (const row of existingRows) {
      existing.set(String(row.id), {
        articleIds: [],
        title: String(row.title || ""),
        state: String(row.state || "new"),
        articleCount: Number(row.article_count || 0),
        firstSeenAt: String(row.first_seen_at || ""),
        lastChangedAt: String(row.last_changed_at || ""),
      });
    }
    // 撤销人工决定后，派生结果可能重新出现一个曾退役的事件 id：
    // 这类事件要重新激活而不是再 INSERT 一次（id 主键会冲突）。
    const retired = new Set<string>(
      (db.prepare(`SELECT id FROM events WHERE active = 0`).all() as any[]).map((row) =>
        String(row.id),
      ),
    );
    const membership = new Map<string, Set<string>>();
    for (const row of db.prepare(`SELECT event_id, article_id FROM event_articles`).all() as any[]) {
      const key = String(row.event_id);
      if (!membership.has(key)) membership.set(key, new Set());
      membership.get(key)!.add(String(row.article_id));
    }
    // 判断"事件消失"还是"本轮截断没看到它"的唯一依据：成员文章还在不在库里。
    // 只取 id（TEXT 主键走 autoindex），不会把 payload 页读进来。
    const existingArticleIds = new Set<string>(
      (db.prepare(`SELECT id FROM articles`).all() as any[]).map((row) => String(row.id))
    );

    const insertEvent = db.prepare(
      `INSERT INTO events (
        id, title, summary, state, first_seen_at, last_changed_at,
        article_count, source_count, independent_source_count, active, payload, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    );
    // first_seen_at / last_changed_at 一并交给调用方取单调值：派生只看截断窗口，
    // 最新成员掉出窗口时派生值会比库里旧（"最后进展"倒退），最早成员掉出时又会比库中新
    // （"首次出现"被推到今天，实测就是活跃事件全变成 5 天内的原因之一）。
    const updateEvent = db.prepare(
      `UPDATE events SET title = ?, summary = ?, state = ?, first_seen_at = ?, last_changed_at = ?,
        article_count = ?, source_count = ?, independent_source_count = ?, payload = ?, updated_at = ?
       WHERE id = ?`
    );
    const retireEvent = db.prepare(`UPDATE events SET active = 0, updated_at = ? WHERE id = ?`);
    // 静默不等于结束：只改状态，不动 active / first_seen_at / 时间线，后续进展进来会自动唤醒。
    // 人工标过 resolved 的不能被机器改口。
    const markDormant = db.prepare(
      `UPDATE events SET state = 'dormant', updated_at = ? WHERE id = ? AND state <> 'resolved'`
    );
    const reactivateEvent = db.prepare(
      `UPDATE events SET title = ?, summary = ?, state = ?, last_changed_at = ?,
        article_count = ?, source_count = ?, independent_source_count = ?, payload = ?,
        active = 1, updated_at = ?
       WHERE id = ?`
    );
    const insertMember = db.prepare(
      `INSERT OR IGNORE INTO event_articles (event_id, article_id, added_at) VALUES (?, ?, ?)`
    );
    const deleteMember = db.prepare(
      `DELETE FROM event_articles WHERE event_id = ? AND article_id = ?`
    );
    const insertEdit = db.prepare(
      `INSERT INTO event_edits (at, event_id, action, actor, detail) VALUES (?, ?, ?, ?, ?)`
    );

    // —— P3：主张与证据 ——
    // P1：主张口径（宣布/计划/进行中/已发生/否认/更正/未知）由规则分类器确定性派生，
    // asserted_at 取主张创建时间；valid_from/valid_to/confirmed_at 没有可靠来源时留空，不推断。
    const upsertClaim = db.prepare(
      `INSERT INTO claims (
        id, event_id, text, verdict, confidence, generated_by, evidence_count,
        claim_type, claim_status, modality_method, modality_confidence, asserted_at,
        active, payload, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET event_id = excluded.event_id, text = excluded.text,
        verdict = excluded.verdict, confidence = excluded.confidence,
        generated_by = excluded.generated_by, evidence_count = excluded.evidence_count,
        claim_type = excluded.claim_type, claim_status = excluded.claim_status,
        modality_method = excluded.modality_method, modality_confidence = excluded.modality_confidence,
        asserted_at = excluded.asserted_at,
        active = 1, payload = excluded.payload, updated_at = excluded.updated_at`
    );
    const upsertEvidence = db.prepare(
      `INSERT INTO evidence (
        id, event_id, claim_id, article_id, relation, source_type, source_name,
        source_url, published_at, quote, verification, matched_offset, content_hash,
        independence_group, independence, extraction, note, active, payload, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'derived', ?, 1, '{}', ?, ?)
      ON CONFLICT(id) DO UPDATE SET event_id = excluded.event_id, claim_id = excluded.claim_id,
        article_id = excluded.article_id, relation = excluded.relation,
        source_type = excluded.source_type, source_name = excluded.source_name,
        source_url = excluded.source_url, published_at = excluded.published_at,
        quote = excluded.quote,
        verification = CASE
          WHEN evidence.quote IS excluded.quote
           AND evidence.verification IN ('quote_verified','quote_not_found','quote_too_short','blocked','paraphrase')
          THEN evidence.verification ELSE excluded.verification END,
        matched_offset = CASE
          WHEN evidence.quote IS excluded.quote
           AND evidence.verification IN ('quote_verified','quote_not_found','quote_too_short','blocked','paraphrase')
          THEN evidence.matched_offset ELSE excluded.matched_offset END,
        content_hash = CASE
          WHEN evidence.quote IS excluded.quote
           AND evidence.verification IN ('quote_verified','quote_not_found','quote_too_short','blocked','paraphrase')
          THEN evidence.content_hash ELSE excluded.content_hash END,
        independence_group = excluded.independence_group,
        independence = excluded.independence,
        note = CASE
          WHEN evidence.quote IS excluded.quote
           AND evidence.verification IN ('quote_verified','quote_not_found','quote_too_short','blocked','paraphrase')
          THEN COALESCE(evidence.note, excluded.note) ELSE excluded.note END,
        active = CASE WHEN evidence.superseded_by IS NOT NULL THEN 0 ELSE 1 END,
        updated_at = excluded.updated_at`
    );
    // 人工更正/补录的证据（payload.manual=true）不随派生快照重建被删链接。
    const clearClaimLinks = db.prepare(
      `DELETE FROM claim_evidence
       WHERE claim_id = ?
         AND evidence_id NOT IN (SELECT id FROM evidence WHERE payload LIKE '%"manual":true%')`,
    );
    const insertClaimLink = db.prepare(
      `INSERT OR IGNORE INTO claim_evidence (claim_id, evidence_id, added_at) VALUES (?, ?, ?)`
    );
    const retireClaim = db.prepare(`UPDATE claims SET active = 0, updated_at = ? WHERE id = ?`);
    const retireEvidence = db.prepare(`UPDATE evidence SET active = 0, updated_at = ? WHERE id = ?`);
    const activeClaimIdsBefore = new Set(
      (db.prepare(`SELECT id FROM claims WHERE active = 1`).all() as any[]).map((row) =>
        String(row.id),
      ),
    );
    // 人工更正/补录的证据不参与"未出现在快照里就退役"的自动清理。
    const activeEvidenceIdsBefore = new Set(
      (db
        .prepare(`SELECT id FROM evidence WHERE active = 1 AND payload NOT LIKE '%"manual":true%'`)
        .all() as any[]).map((row) => String(row.id)),
    );
    const seenClaimIds = new Set<string>();
    const seenEvidenceIds = new Set<string>();

    // —— P4：时间线（每条带明确来源 kind，不混用、不推测）——
    const upsertTimeline = db.prepare(
      `INSERT INTO event_timeline (
        id, event_id, kind, at, label, source_name, article_id, source_url,
        payload, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET event_id = excluded.event_id, kind = excluded.kind,
        at = excluded.at, label = excluded.label, source_name = excluded.source_name,
        article_id = excluded.article_id, source_url = excluded.source_url,
        active = 1, updated_at = excluded.updated_at`
    );
    const retireTimeline = db.prepare(
      `UPDATE event_timeline SET active = 0, updated_at = ? WHERE id = ?`
    );
    const ingestedAtStmt = db.prepare(
      `SELECT first_ingested_at FROM articles WHERE id = ?`
    );
    const activeTimelineIdsBefore = new Set(
      (db.prepare(`SELECT id FROM event_timeline WHERE active = 1`).all() as any[]).map((row) =>
        String(row.id),
      ),
    );
    const seenTimelineIds = new Set<string>();

    const seen = new Set<string>();
    // 实体词典在事务外构建，避免长时间持锁；构建结果按文章数缓存。
    const entityLexicon = loadEntityLexicon(db);
    db.exec("BEGIN");
    try {
      for (const bundle of bundles) {
        const event = bundle.event;
        const id = String(event.id);
        if (!id) continue;
        seen.add(id);
        const nextIds = event.articleIds.map(String);
        const previous = membership.get(id) || new Set<string>();
        const { added, removed } = diffMembership(previous, nextIds);
        // 事件主体与实体：从成员文章的实体提及里按出现次数聚合（确定性，不调用模型）。
        const entityCounts = new Map<string, number>();
        for (const article of bundle.articles) {
          // 深度分析过的文章带实体提及；尚未分析的文章走确定性兜底：
          // 静态常见主体 + 从已有标注提炼的实体词典 + 标题「主体：」前缀。
          const mentions = (article.entityMentions && article.entityMentions.length > 0)
            ? article.entityMentions
            : inferEntityMentionsWithLexicon(
                article as EntitySourceArticle,
                entityLexicon,
                (item) => inferDefaultEntityMentions(item as any),
              );
          for (const mention of mentions) {
            const name = canonicalEntityName((mention as any)?.name);
            if (!name || name.length < 2) continue;
            entityCounts.set(name, (entityCounts.get(name) || 0) + 1);
          }
        }
        const entities = [...entityCounts.entries()]
          .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
          .slice(0, 8)
          .map(([name]) => name);
        const sources = [
          ...new Set(bundle.articles.map((article) => String(article.sourceName || '')).filter(Boolean)),
        ].slice(0, 20);
        // 主体只认“出现在标题里”的实体；只在摘要出现的记提及。
        const titleText = `${event.canonicalTitle || ''} ${bundle.articles.map((article) => article.title || '').join(' ')}`;
        const payload = JSON.stringify({
          claimIds: event.claimIds,
          evidenceIds: event.evidenceIds,
          delta: event.delta,
          watchlistIds: event.watchlistIds,
          subject: pickTitleSubject(entities, titleText),
          entities,
          sources,
        });
        const before = existing.get(id);
        if (!before && retired.has(id)) {
          reactivateEvent.run(
            event.canonicalTitle,
            event.summary,
            event.state,
            event.lastChangedAt,
            event.articleIds.length,
            event.sourceCount,
            event.independentSourceCount,
            payload,
            nowIso,
            id,
          );
          retired.delete(id);
          stats.updated += 1;
          insertEdit.run(
            nowIso,
            id,
            "update",
            opts.actor,
            JSON.stringify({ reactivated: true, articles: nextIds.length }),
          );
        } else if (!before) {
          insertEvent.run(
            id,
            event.canonicalTitle,
            event.summary,
            event.state,
            event.firstSeenAt,
            event.lastChangedAt,
            event.articleIds.length,
            event.sourceCount,
            event.independentSourceCount,
            payload,
            nowIso,
            nowIso,
          );
          stats.created += 1;
          insertEdit.run(
            nowIso,
            id,
            "create",
            opts.actor,
            JSON.stringify({ articles: nextIds.length }),
          );
        } else {
          // 时间轴单调：首次出现只向前、最后进展只向后，不被截断窗口拽回去。
          const firstSeen =
            before.firstSeenAt && before.firstSeenAt < event.firstSeenAt
              ? before.firstSeenAt
              : event.firstSeenAt;
          const lastChanged =
            before.lastChangedAt && before.lastChangedAt > event.lastChangedAt
              ? before.lastChangedAt
              : event.lastChangedAt;
          const changed =
            before.title !== event.canonicalTitle ||
            before.state !== event.state ||
            before.articleCount !== event.articleIds.length ||
            before.firstSeenAt !== firstSeen ||
            before.lastChangedAt !== lastChanged ||
            added.length > 0 ||
            removed.length > 0;
          if (changed) {
            updateEvent.run(
              event.canonicalTitle,
              event.summary,
              // 静默事件重新出现在快照里就是被唤醒：写回派生状态即可，
              // 上面 changed 判定已保证 dormant → new/changed 一定会落到这条更新。
              event.state,
              firstSeen,
              lastChanged,
              event.articleIds.length,
              event.sourceCount,
              event.independentSourceCount,
              payload,
              nowIso,
              id,
            );
            stats.updated += 1;
            insertEdit.run(
              nowIso,
              id,
              "update",
              opts.actor,
              JSON.stringify({
                articles: event.articleIds.length,
                sources: event.sourceCount,
                state: event.state,
              }),
            );
          } else {
            stats.unchanged += 1;
          }
        }
        for (const articleId of added) {
          insertMember.run(id, articleId, nowIso);
          stats.articleAdded += 1;
        }
        for (const articleId of removed) {
          deleteMember.run(id, articleId);
          stats.articleRemoved += 1;
        }
        if (added.length || removed.length) {
          insertEdit.run(
            nowIso,
            id,
            "membership",
            opts.actor,
            JSON.stringify({ added, removed }),
          );
        }
        membership.set(id, new Set(nextIds));

        // P2：实体索引随快照同步（只写派生提及，不生成新内容）。
        try {
          syncEventEntities(db, id, entities[0] || "", entities, event.firstSeenAt, nowIso);
        } catch {
          // 实体索引失败不影响事件/主张落库。
        }

        // —— 主张/证据随快照落库：只写派生结果，不生成新内容 ——
        const evidenceById = new Map(bundle.evidence.map((item) => [String(item.id), item]));
        for (const evidence of bundle.evidence) {
          const evidenceId = String(evidence.id || "");
          if (!evidenceId) continue;
          upsertEvidence.run(
            evidenceId,
            id,
            evidence.claimId || null,
            evidence.articleId || null,
            evidence.relation,
            evidence.sourceType,
            evidence.sourceName || "",
            evidence.sourceUrl || null,
            evidence.publishedAt || null,
            evidence.quote || null,
            evidence.verification,
            evidence.matchedOffset ?? null,
            evidence.contentHash || null,
            evidenceIndependenceGroup(evidence.sourceName, evidence.sourceUrl) || null,
            evidenceIndependence(evidence.sourceType),
            evidence.note || null,
            nowIso,
            nowIso,
          );
          seenEvidenceIds.add(evidenceId);
          stats.evidence += 1;
        }
        for (const claim of bundle.claims) {
          const claimId = String(claim.id || "");
          if (!claimId) continue;
          const modality = classifyClaimModality(claim.text);
          upsertClaim.run(
            claimId,
            id,
            claim.text,
            claim.verdict,
            claim.confidence ?? null,
            claim.generatedBy,
            claim.evidenceIds.length,
            modality.claimType,
            modality.claimStatus,
            modality.method,
            modality.confidence,
            claim.createdAt || nowIso,
            JSON.stringify({ evidenceIds: claim.evidenceIds, modality }),
            claim.createdAt || nowIso,
            nowIso,
          );
          seenClaimIds.add(claimId);
          stats.claims += 1;
          // 链接表按主张重建，保证与本次派生一致（撤销/重复重建都幂等）。
          clearClaimLinks.run(claimId);
          for (const evidenceId of claim.evidenceIds) {
            if (evidenceById.has(String(evidenceId))) {
              insertClaimLink.run(claimId, String(evidenceId), nowIso);
            }
          }
        }

        const timelineEntries = buildTimelineEntries(bundle, {
          ingestedAt: (articleId) =>
            (ingestedAtStmt.get(articleId) as any)?.first_ingested_at || undefined,
          nowIso,
        });
        for (const entry of timelineEntries) {
          upsertTimeline.run(
            entry.id,
            id,
            entry.kind,
            entry.at,
            entry.label,
            entry.sourceName || null,
            entry.articleId || null,
            entry.sourceUrl || null,
            nowIso,
            nowIso,
          );
          seenTimelineIds.add(entry.id);
          stats.timeline += 1;
        }
      }

      // 快照中不再出现的主张/证据只退役、不删除，保留可回溯历史。
      for (const claimId of activeClaimIdsBefore) {
        if (seenClaimIds.has(claimId)) continue;
        retireClaim.run(nowIso, claimId);
        stats.claimsRetired += 1;
      }
      for (const evidenceId of activeEvidenceIdsBefore) {
        if (seenEvidenceIds.has(evidenceId)) continue;
        retireEvidence.run(nowIso, evidenceId);
        stats.evidenceRetired += 1;
      }
      for (const timelineId of activeTimelineIdsBefore) {
        if (seenTimelineIds.has(timelineId)) continue;
        retireTimeline.run(nowIso, timelineId);
        stats.timelineRetired += 1;
      }

      // —— 生命周期：本轮没出现的活跃事件，先分清「消失」与「没看到」 ——
      // 派生每轮只吃窗口内最新 3000 篇（线上 14 天内有 8857 篇），所以"不在快照里"
      // 绝大多数只是排不进截断。一律按 not_in_snapshot 退役，等于每天把 700–1200 个
      // 仍然存活的事件判成消失，连带退役它们的主张/证据/时间线 —— 事件库因此
      // 不可能有超过 5 天的生命周期（实测活跃事件最早 first_seen 就是截断深度）。
      const nowMs = Date.parse(nowIso);
      const dormantCutoff = Number.isFinite(nowMs) ? nowMs - EVENT_DORMANT_AFTER_DAYS * LIFECYCLE_DAY_MS : 0;
      const retireCutoff = Number.isFinite(nowMs) ? nowMs - EVENT_RETIRE_AFTER_DAYS * LIFECYCLE_DAY_MS : 0;
      for (const [id, row] of existing) {
        if (seen.has(id)) continue;
        const members = membership.get(id);
        const survivors = members ? [...members].filter((a) => existingArticleIds.has(a)).length : 0;
        const lastChanged = Date.parse(row.lastChangedAt || "");
        const stale = Number.isFinite(lastChanged) ? lastChanged : 0;
        if (survivors === 0) {
          // 成员文章已被保留策略删除：这才是真消失。
          retireEvent.run(nowIso, id);
          stats.retired += 1;
          stats.articlesGone += 1;
          insertEdit.run(
            nowIso,
            id,
            "retire",
            opts.actor,
            JSON.stringify({ reason: "articles_gone", members: members ? members.size : 0 }),
          );
          continue;
        }
        if (stale && stale < retireCutoff) {
          retireEvent.run(nowIso, id);
          stats.retired += 1;
          stats.agedOut += 1;
          insertEdit.run(
            nowIso,
            id,
            "retire",
            opts.actor,
            JSON.stringify({ reason: "aged_out", lastChangedAt: row.lastChangedAt, members: survivors }),
          );
          continue;
        }
        // 静默够久才改状态；刚掉出窗口的保持原状，别把"昨天还有进展"说成静默。
        if (
          row.state !== "dormant" &&
          row.state !== "resolved" &&
          stale &&
          stale < dormantCutoff
        ) {
          markDormant.run(nowIso, id);
          stats.dormant += 1;
          insertEdit.run(
            nowIso,
            id,
            "lapse",
            opts.actor,
            JSON.stringify({
              reason: "out_of_window",
              members: survivors,
              lastChangedAt: row.lastChangedAt,
            }),
          );
        }
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return { ...stats, durationMs: Date.now() - startedAt };
  } finally {
    db.close();
  }
}

/**
 * 从语料构建事件并落库。窗口与上限固定，保证每次重建口径一致，
 * 否则"退役"会把窗口外的旧事件误判为消失。
 */
export function persistCorpusEvents(
  articles: NewsArticle[],
  opts: {
    actor: string;
    withinDays?: number;
    maxArticles?: number;
    nowIso?: string;
  },
): PersistStats {
  const nowIso = opts.nowIso || new Date().toISOString();
  const windowDays = opts.withinDays ?? EVENT_PERSIST_WINDOW_DAYS;
  const maxArticles = opts.maxArticles ?? EVENT_PERSIST_MAX_ARTICLES;
  const recent = selectRecentArticles(articles, windowDays, maxArticles, Date.parse(nowIso));
  const inWindow = countArticlesWithin(articles, windowDays, Date.parse(nowIso));
  // 派生之前先 hydrate「已逐字核验」引文索引 —— 与浏览器端 useCorpusStore 同一个动作。
  // 此前服务端从来没做过这一步，所以 isQuoteVerified 在服务端恒为不命中，
  // 唯一的保命逻辑是入库时「引文文本没变就保留原结论」。
  // 后果实测于 2026-12-13：正文补全后重算事件，引文从摘要句换成正文句，
  // 549 条里 **322 条已核验记录直接回落**（要靠再跑一轮核验才能补回来）。
  //  hydrate 之后，重建是幂等的：结论跟着内容走，不跟着文本变更丢。
  try {
    setVerifiedQuoteFingerprints(listVerifiedQuoteFingerprints());
  } catch {
    /* 读不到索引就按未核验派生，不阻塞事件落库 */
  }
  const derived = buildEventBundles(recent);
  const overrides = listActiveOverrides();
  const applied = applyEventOverrides(derived, overrides);
  const stats = persistEventSnapshots(applied.bundles, {
    actor: opts.actor,
    nowIso,
    inWindowArticles: inWindow,
  });
  // 截断量要露出来：窗口内还有多少篇没进这一轮。这个数 > 0 时，
  // "本轮没派生出某事件"就不能解释成"这件事没有新进展"。
  stats.windowTruncated = Math.max(0, inWindow - recent.length);
  return stats;
}

/**
 * 文章 id → 活跃事件 id。
 * 词频要把「报道篇数」和「独立事件数」分开说时用这张映射，
 * 保证与首页/事件库读的是同一份事件归档，不在前端另算。
 */
export function articleEventMap(): Map<string, string> {
  const map = new Map<string, string>();
  if (!fs.existsSync(databaseFile())) return map;
  const db = openDatabase();
  try {
    const rows = db
      .prepare(
        `SELECT ea.article_id AS article_id, ea.event_id AS event_id
         FROM event_articles ea
         JOIN events e ON e.id = ea.event_id AND e.active = 1`,
      )
      .all() as Array<{ article_id: string; event_id: string }>;
    for (const row of rows) map.set(String(row.article_id), String(row.event_id));
  } finally {
    db.close();
  }
  return map;
}

export interface PersistedEventRow {
  id: string;
  title: string;
  summary: string;
  state: string;
  firstSeenAt: string;
  lastChangedAt: string;
  articleCount: number;
  sourceCount: number;
  independentSourceCount: number;
  updatedAt: string;
  /** 按已落库主张口径汇总的表述建议；没有实质口径时缺省 */
  wording?: EventWordingSummary | null;
}

export function listPersistedEvents(limit = 50, offset = 0): PersistedEventRow[] {
  if (NO_PERSIST) return [];
  const db = openDatabase();
  try {
    const rows = db.prepare(
      `SELECT id, title, summary, state, first_seen_at, last_changed_at,
              article_count, source_count, independent_source_count, updated_at
       FROM events WHERE active = 1
       ORDER BY last_changed_at DESC, id ASC
       LIMIT ? OFFSET ?`
    ).all(Math.max(1, Math.min(200, limit)), Math.max(0, offset)) as any[];
    return rows.map((row) => ({
      id: String(row.id),
      title: String(row.title || ""),
      summary: String(row.summary || ""),
      state: String(row.state || "new"),
      firstSeenAt: String(row.first_seen_at || ""),
      lastChangedAt: String(row.last_changed_at || ""),
      articleCount: Number(row.article_count || 0),
      sourceCount: Number(row.source_count || 0),
      independentSourceCount: Number(row.independent_source_count || 0),
      updatedAt: String(row.updated_at || ""),
    }));
  } finally {
    db.close();
  }
}

export interface EventFacets {
  subject: string;
  entities: string[];
  sources: string[];
}

/** 读取事件落库 payload 里的主体/实体/来源清单；未回填时返回空值，不猜。 */
export function getEventFacets(eventId: string): EventFacets {
  const empty: EventFacets = { subject: '', entities: [], sources: [] };
  if (NO_PERSIST) return empty;
  const db = openDatabase();
  try {
    const row = db
      .prepare(`SELECT payload FROM events WHERE id = ? AND active = 1`)
      .get(eventId) as any;
    if (!row) return empty;
    let payload: any = {};
    try {
      payload = JSON.parse(String(row.payload || "{}"));
    } catch {
      payload = {};
    }
    return {
      subject: String(payload.subject || ""),
      entities: Array.isArray(payload.entities) ? payload.entities.map(String).slice(0, 8) : [],
      sources: Array.isArray(payload.sources) ? payload.sources.map(String).slice(0, 20) : [],
    };
  } finally {
    db.close();
  }
}

export interface RelatedEventRow {
  id: string;
  title: string;
  state: string;
  lastChangedAt: string;
  independentSourceCount: number;
  sharedEntities: string[];
  sameSubject: boolean;
}

/**
 * 事件间关联（3.0 增量 · 事件中心）：按落库主体与实体重合度找同一主体/同一线索的活跃事件。
 * 只做确定性匹配（主体相同或共享实体），不做语义推测；没有主体数据的旧事件不参与。
 */
export function listRelatedEvents(eventId: string, limit = 5): RelatedEventRow[] {
  if (NO_PERSIST) return [];
  const facets = getEventFacets(eventId);
  if (!facets.subject && facets.entities.length === 0) return [];
  const db = openDatabase();
  try {
    const rows = db
      .prepare(
        `SELECT id, title, state, last_changed_at, independent_source_count, payload
         FROM events WHERE active = 1 AND id <> ?`,
      )
      .all(eventId) as any[];
    const scored: Array<RelatedEventRow & { score: number }> = [];
    for (const row of rows) {
      let payload: any = {};
      try {
        payload = JSON.parse(String(row.payload || "{}"));
      } catch {
        continue;
      }
      const subject = String(payload.subject || "");
      const entities: string[] = Array.isArray(payload.entities) ? payload.entities.map(String) : [];
      const sameSubject = Boolean(subject && facets.subject && subject === facets.subject);
      const shared = entities.filter((name) => facets.entities.includes(name));
      if (!sameSubject && shared.length === 0) continue;
      scored.push({
        id: String(row.id),
        title: String(row.title || ""),
        state: String(row.state || "new"),
        lastChangedAt: String(row.last_changed_at || ""),
        independentSourceCount: Number(row.independent_source_count || 0),
        sharedEntities: shared.slice(0, 4),
        sameSubject,
        score: (sameSubject ? 3 : 0) + shared.length,
      });
    }
    return scored
      .sort(
        (left, right) =>
          right.score - left.score || right.lastChangedAt.localeCompare(left.lastChangedAt),
      )
      .slice(0, Math.max(1, limit))
      .map(({ score: _score, ...rest }) => rest);
  } finally {
    db.close();
  }
}

export interface PersistedEventDetail {
  event: PersistedEventRow;
  articles: Array<{
    id: string;
    title: string;
    sourceName: string;
    publishedAt: string;
    url: string;
  }>;
  edits: Array<{ at: string; action: string; actor: string; detail: string }>;
}

export function getPersistedEvent(id: string): PersistedEventDetail | null {
  if (NO_PERSIST) return null;
  const db = openDatabase();
  try {
    const row = db
      .prepare(
        `SELECT id, title, summary, state, first_seen_at, last_changed_at,
                article_count, source_count, independent_source_count, updated_at
         FROM events WHERE id = ?`
      )
      .get(id) as any;
    if (!row) return null;
    // articles 表只存 payload：标题与原文链接从 JSON 里取，不在 SQL 里假造列。
    const members = db.prepare(
      `SELECT a.id AS id, a.payload AS payload, a.source_name AS source_name,
              a.published_at AS published_at
       FROM event_articles ea
       JOIN articles a ON a.id = ea.article_id
       WHERE ea.event_id = ?
       ORDER BY a.published_at DESC`
    ).all(id) as any[];
    const edits = db.prepare(
      `SELECT at, action, actor, detail FROM event_edits WHERE event_id = ? ORDER BY id DESC LIMIT 30`
    ).all(id) as any[];
    return {
      event: {
        id: String(row.id),
        title: String(row.title || ""),
        summary: String(row.summary || ""),
        state: String(row.state || "new"),
        firstSeenAt: String(row.first_seen_at || ""),
        lastChangedAt: String(row.last_changed_at || ""),
        articleCount: Number(row.article_count || 0),
        sourceCount: Number(row.source_count || 0),
        independentSourceCount: Number(row.independent_source_count || 0),
        updatedAt: String(row.updated_at || ""),
      },
      articles: members.map((item) => {
        let payload: any = {};
        try {
          payload = JSON.parse(String(item.payload || "{}"));
        } catch {
          payload = {};
        }
        return {
          id: String(item.id),
          title: String(payload.title || ""),
          sourceName: String(item.source_name || ""),
          publishedAt: String(item.published_at || ""),
          url: String(payload.sourceUrl || ""),
        };
      }),
      edits: edits.map((item) => ({
        at: String(item.at),
        action: String(item.action),
        actor: String(item.actor),
        detail: String(item.detail || "{}"),
      })),
    };
  } finally {
    db.close();
  }
}

export function eventPersistStats(): {
  active: number;
  retired: number;
  /** 活跃集里「暂无新进展」的个数：仍在跟踪，只是掉出派生窗口或已静默 */
  dormant: number;
  members: number;
  lastPersistAt: string | null;
  multiArticle: number;
} {
  if (NO_PERSIST) {
    return { active: 0, retired: 0, dormant: 0, members: 0, lastPersistAt: null, multiArticle: 0 };
  }
  const db = openDatabase();
  try {
    const active = Number((db.prepare(`SELECT COUNT(*) AS n FROM events WHERE active = 1`).get() as any)?.n || 0);
    const dormant = Number(
      (db.prepare(`SELECT COUNT(*) AS n FROM events WHERE active = 1 AND state = 'dormant'`).get() as any)?.n || 0
    );
    const retired = Number((db.prepare(`SELECT COUNT(*) AS n FROM events WHERE active = 0`).get() as any)?.n || 0);
    // 只统计活跃事件的成员关系；退役事件仍保留历史行，但不计入当前口径。
    const members = Number(
      (db.prepare(
        `SELECT COUNT(*) AS n FROM event_articles ea
         JOIN events e ON e.id = ea.event_id AND e.active = 1`
      ).get() as any)?.n || 0
    );
    const multi = Number(
      (db.prepare(`SELECT COUNT(*) AS n FROM events WHERE active = 1 AND article_count > 1`).get() as any)?.n || 0
    );
    const last = db.prepare(
      `SELECT at FROM event_edits WHERE action = 'update' OR action = 'create' ORDER BY id DESC LIMIT 1`
    ).get() as any;
    return {
      active,
      retired,
      dormant,
      members,
      lastPersistAt: last?.at ? String(last.at) : null,
      multiArticle: multi,
    };
  } finally {
    db.close();
  }
}

// —— 人工合并 / 拆分（3.0 P2-2）——

import crypto from "node:crypto";

function splitEventId(parentId: string, articleIds: string[]): string {
  const seed = `${parentId}|${[...articleIds].sort().join(",")}`;
  return `evt_split_${crypto.createHash("sha1").update(seed).digest("hex").slice(0, 10)}`;
}

export function listActiveOverrides(): EventOverrideRecord[] {
  if (NO_PERSIST) return [];
  const db = openDatabase();
  try {
    const rows = db
      .prepare(`SELECT id, kind, payload FROM event_overrides WHERE active = 1 ORDER BY id ASC`)
      .all() as any[];
    const output: EventOverrideRecord[] = [];
    for (const row of rows) {
      try {
        const payload = JSON.parse(String(row.payload || "{}"));
        if (row.kind === "merge" && payload.targetId && Array.isArray(payload.sourceIds)) {
          output.push({
            id: Number(row.id),
            kind: "merge",
            targetId: String(payload.targetId),
            sourceIds: payload.sourceIds.map(String),
          });
        } else if (
          row.kind === "split" &&
          payload.parentId &&
          Array.isArray(payload.articleIds) &&
          payload.newEventId
        ) {
          output.push({
            id: Number(row.id),
            kind: "split",
            parentId: String(payload.parentId),
            articleIds: payload.articleIds.map(String),
            newEventId: String(payload.newEventId),
            title: String(payload.title || ""),
          });
        }
      } catch {
        /* 坏行跳过，不阻塞重建 */
      }
    }
    return output;
  } finally {
    db.close();
  }
}

export function listOverrides(limit = 30): Array<{
  id: number;
  kind: string;
  payload: string;
  active: boolean;
  actor: string;
  createdAt: string;
  deactivatedAt: string | null;
}> {
  if (NO_PERSIST) return [];
  const db = openDatabase();
  try {
    const rows = db
      .prepare(
        `SELECT id, kind, payload, active, actor, created_at, deactivated_at
         FROM event_overrides ORDER BY id DESC LIMIT ?`
      )
      .all(Math.max(1, Math.min(200, limit))) as any[];
    return rows.map((row) => ({
      id: Number(row.id),
      kind: String(row.kind),
      payload: String(row.payload || "{}"),
      active: Number(row.active) === 1,
      actor: String(row.actor || ""),
      createdAt: String(row.created_at || ""),
      deactivatedAt: row.deactivated_at ? String(row.deactivated_at) : null,
    }));
  } finally {
    db.close();
  }
}

export interface OverrideResult {
  ok: boolean;
  id?: number;
  newEventId?: string;
  error?: string;
}

/** 合并：把 sourceIds 的文章并入 targetId。两个事件都必须存在且处于活跃状态。 */
export function createMergeOverride(input: {
  targetId: string;
  sourceIds: string[];
  actor: string;
  nowIso?: string;
}): OverrideResult {
  if (NO_PERSIST) return { ok: false, error: "not_persisted" };
  const nowIso = input.nowIso || new Date().toISOString();
  const targetId = String(input.targetId || "").trim();
  const sourceIds = [...new Set(input.sourceIds.map(String).map((id) => id.trim()).filter(Boolean))].filter(
    (id) => id !== targetId,
  );
  if (!targetId || sourceIds.length === 0) return { ok: false, error: "need_target_and_source" };
  const db = openDatabase();
  try {
    const exists = db.prepare(`SELECT 1 FROM events WHERE id = ? AND active = 1`);
    if (!exists.get(targetId)) return { ok: false, error: "target_not_active" };
    for (const id of sourceIds) {
      if (!exists.get(id)) return { ok: false, error: `source_not_active:${id}` };
    }
    const payload = JSON.stringify({ targetId, sourceIds });
    const result = db
      .prepare(`INSERT INTO event_overrides (kind, payload, active, actor, created_at) VALUES ('merge', ?, 1, ?, ?)`)
      .run(payload, input.actor, nowIso);
    const edit = db.prepare(
      `INSERT INTO event_edits (at, event_id, action, actor, detail) VALUES (?, ?, 'merge', ?, ?)`
    );
    edit.run(nowIso, targetId, input.actor, payload);
    for (const id of sourceIds) edit.run(nowIso, id, input.actor, JSON.stringify({ mergedInto: targetId }));
    return { ok: true, id: Number(result.lastInsertRowid) };
  } finally {
    db.close();
  }
}

/** 拆分：从 parentId 中取出 articleIds 组成新事件（父事件至少保留一篇）。 */
export function createSplitOverride(input: {
  parentId: string;
  articleIds: string[];
  title: string;
  actor: string;
  nowIso?: string;
}): OverrideResult {
  if (NO_PERSIST) return { ok: false, error: "not_persisted" };
  const nowIso = input.nowIso || new Date().toISOString();
  const parentId = String(input.parentId || "").trim();
  const articleIds = [...new Set(input.articleIds.map(String).map((id) => id.trim()).filter(Boolean))];
  if (!parentId || articleIds.length === 0) return { ok: false, error: "need_parent_and_articles" };
  const db = openDatabase();
  try {
    const members = db
      .prepare(`SELECT article_id FROM event_articles WHERE event_id = ?`)
      .all(parentId) as any[];
    const memberSet = new Set(members.map((row) => String(row.article_id)));
    if (memberSet.size === 0) return { ok: false, error: "parent_has_no_members" };
    if (articleIds.some((id) => !memberSet.has(id))) return { ok: false, error: "article_not_in_event" };
    if (articleIds.length >= memberSet.size) return { ok: false, error: "cannot_split_whole_event" };
    const newEventId = splitEventId(parentId, articleIds);
    const payload = JSON.stringify({ parentId, articleIds, newEventId, title: input.title || "" });
    const result = db
      .prepare(`INSERT INTO event_overrides (kind, payload, active, actor, created_at) VALUES ('split', ?, 1, ?, ?)`)
      .run(payload, input.actor, nowIso);
    db.prepare(
      `INSERT INTO event_edits (at, event_id, action, actor, detail) VALUES (?, ?, 'split', ?, ?)`
    ).run(nowIso, parentId, input.actor, payload);
    db.prepare(
      `INSERT INTO event_edits (at, event_id, action, actor, detail) VALUES (?, ?, 'create', ?, ?)`
    ).run(nowIso, newEventId, input.actor, JSON.stringify({ splitFrom: parentId }));
    return { ok: true, id: Number(result.lastInsertRowid), newEventId };
  } finally {
    db.close();
  }
}

/** 撤销一条人工决定（软删除），下次重建即按派生结果恢复。 */
export function deactivateOverride(id: number, actor: string, nowIso = new Date().toISOString()): OverrideResult {
  if (NO_PERSIST) return { ok: false, error: "not_persisted" };
  const db = openDatabase();
  try {
    const result = db
      .prepare(`UPDATE event_overrides SET active = 0, deactivated_at = ? WHERE id = ? AND active = 1`)
      .run(nowIso, id);
    if (Number(result.changes) === 0) return { ok: false, error: "override_not_active" };
    db.prepare(
      `INSERT INTO event_edits (at, event_id, action, actor, detail) VALUES (?, 'override', 'undo', ?, ?)`
    ).run(nowIso, actor, JSON.stringify({ overrideId: id }));
    return { ok: true, id };
  } finally {
    db.close();
  }
}

// —— 3.0 P3：主张-证据读取 ——

export interface EventClaimView {
  id: string;
  text: string;
  verdict: string;
  confidence: number | null;
  generatedBy: string;
  /** P1 口径：宣布 / 计划 / 进行中 / 已发生 / 否认 / 更正 / 未知 */
  claimType: string;
  claimStatus: string;
  modalityMethod: string;
  modalityConfidence: number | null;
  assertedAt: string | null;
  confirmedAt: string | null;
  validFrom: string | null;
  validTo: string | null;
  evidence: Array<{
    id: string;
    relation: string;
    sourceType: string;
    sourceName: string;
    sourceUrl: string | null;
    publishedAt: string | null;
    quote: string | null;
    verification: string;
    note: string | null;
    independenceGroup: string | null;
    independence: string;
    extraction: string;
    active: boolean;
  }>;
}

/** 某事件的主张及其证据引用（含原文引文与核验状态），供管理台逐条回溯。 */
export function listEventClaims(eventId: string): EventClaimView[] {
  if (NO_PERSIST) return [];
  const db = openDatabase();
  try {
    const claimRows = db
      .prepare(
        `SELECT id, text, verdict, confidence, generated_by, evidence_count,
                claim_type, claim_status, modality_method, modality_confidence,
                asserted_at, confirmed_at, valid_from, valid_to
         FROM claims WHERE event_id = ? AND active = 1
         ORDER BY evidence_count DESC, id ASC`
      )
      .all(eventId) as any[];
    const evidenceRows = db
      .prepare(
        `SELECT e.* FROM claim_evidence ce
         JOIN evidence e ON e.id = ce.evidence_id
         WHERE ce.claim_id = ? AND e.active = 1
         ORDER BY e.published_at ASC, e.id ASC`
      );
    return claimRows.map((row) => ({
      id: String(row.id),
      text: String(row.text || ""),
      verdict: String(row.verdict || "inference"),
      confidence: row.confidence === null || row.confidence === undefined ? null : Number(row.confidence),
      generatedBy: String(row.generated_by || "deterministic"),
      claimType: String(row.claim_type || "unknown"),
      claimStatus: String(row.claim_status || "unknown"),
      modalityMethod: String(row.modality_method || ""),
      modalityConfidence:
        row.modality_confidence === null || row.modality_confidence === undefined
          ? null
          : Number(row.modality_confidence),
      assertedAt: row.asserted_at ? String(row.asserted_at) : null,
      confirmedAt: row.confirmed_at ? String(row.confirmed_at) : null,
      validFrom: row.valid_from ? String(row.valid_from) : null,
      validTo: row.valid_to ? String(row.valid_to) : null,
      evidence: (evidenceRows.all(String(row.id)) as any[]).map((evidence) => ({
        id: String(evidence.id),
        relation: String(evidence.relation || "context"),
        sourceType: String(evidence.source_type || "unknown"),
        sourceName: String(evidence.source_name || ""),
        sourceUrl: evidence.source_url ? String(evidence.source_url) : null,
        publishedAt: evidence.published_at ? String(evidence.published_at) : null,
        quote: evidence.quote ? String(evidence.quote) : null,
        verification: String(evidence.verification || "unverified"),
        note: evidence.note ? String(evidence.note) : null,
        independenceGroup: evidence.independence_group ? String(evidence.independence_group) : null,
        independence: String(evidence.independence || "unknown"),
        extraction: String(evidence.extraction || "derived"),
        active: Number(evidence.active) === 1,
      })),
    }));
  } finally {
    db.close();
  }
}

/** 主张/证据总体计数：验收时直接读库复算，不由前端编造。 */
export function claimEvidenceStats(): {
  claims: number;
  evidence: number;
  quoteVerified: number;
  independenceGroups: number;
  claimsWithoutEvidence: number;
} {
  if (NO_PERSIST) {
    return { claims: 0, evidence: 0, quoteVerified: 0, independenceGroups: 0, claimsWithoutEvidence: 0 };
  }
  const db = openDatabase();
  try {
    const claims = Number((db.prepare(`SELECT COUNT(*) AS n FROM claims WHERE active = 1`).get() as any)?.n || 0);
    const evidence = Number((db.prepare(`SELECT COUNT(*) AS n FROM evidence WHERE active = 1`).get() as any)?.n || 0);
    const quoteVerified = Number(
      (db.prepare(`SELECT COUNT(*) AS n FROM evidence WHERE active = 1 AND verification = 'quote_verified'`).get() as any)?.n || 0
    );
    const independenceGroups = Number(
      (db.prepare(
        `SELECT COUNT(DISTINCT independence_group) AS n FROM evidence
         WHERE active = 1 AND independence_group IS NOT NULL AND independence_group <> ''`
      ).get() as any)?.n || 0
    );
    const claimsWithoutEvidence = Number(
      (db.prepare(`SELECT COUNT(*) AS n FROM claims WHERE active = 1 AND evidence_count = 0`).get() as any)?.n || 0
    );
    return { claims, evidence, quoteVerified, independenceGroups, claimsWithoutEvidence };
  } finally {
    db.close();
  }
}

// —— 3.0 P4：双时间轴读取 ——

export interface TimelineViewEntry {
  id: string;
  kind: string;
  at: string;
  label: string;
  sourceName: string | null;
  articleId: string | null;
  sourceUrl: string | null;
}

/** 某事件的时间线，按真实时间升序；kind 由可选参数过滤，不做任何时间换算。 */
export function listEventTimeline(eventId: string, kind?: string): TimelineViewEntry[] {
  if (NO_PERSIST) return [];
  const db = openDatabase();
  try {
    const rows = (
      kind
        ? db
            .prepare(
              `SELECT id, kind, at, label, source_name, article_id, source_url
               FROM event_timeline WHERE event_id = ? AND kind = ? AND active = 1
               ORDER BY at ASC, id ASC`
            )
            .all(eventId, kind)
        : db
            .prepare(
              `SELECT id, kind, at, label, source_name, article_id, source_url
               FROM event_timeline WHERE event_id = ? AND active = 1
               ORDER BY at ASC, id ASC`
            )
            .all(eventId)
    ) as any[];
    return rows.map((row) => ({
      id: String(row.id),
      kind: String(row.kind),
      at: String(row.at),
      label: String(row.label || ""),
      sourceName: row.source_name ? String(row.source_name) : null,
      articleId: row.article_id ? String(row.article_id) : null,
      sourceUrl: row.source_url ? String(row.source_url) : null,
    }));
  } finally {
    db.close();
  }
}

/** 时间线总量与各来源计数：验收时读库复算，不给推测口径留位置。 */
export function timelineSummary(): { entries: number; byKind: Record<string, number> } {
  if (NO_PERSIST) return { entries: 0, byKind: {} };
  const db = openDatabase();
  try {
    const rows = db
      .prepare(
        `SELECT kind, COUNT(*) AS n FROM event_timeline WHERE active = 1 GROUP BY kind`
      )
      .all() as any[];
    const byKind: Record<string, number> = {};
    let entries = 0;
    for (const row of rows) {
      byKind[String(row.kind)] = Number(row.n || 0);
      entries += Number(row.n || 0);
    }
    return { entries, byKind };
  } finally {
    db.close();
  }
}

// —— 3.0 P5：用户侧事件库读取 ——

/** 公开事件库列表：只返回活跃事件，支持按标题关键词过滤（LIKE，仅作检索入口）。 */
/**
 * 事件库列表的「表述口径」：一次分组查询取这一页事件的主张口径计数，
 * 规则与事件研究面板共用 expressionWording（不调用模型，不改原文）。
 */
function eventWordingMap(db: DatabaseSync, ids: string[]): Map<string, EventWordingSummary> {
  const result = new Map<string, EventWordingSummary>();
  if (ids.length === 0) return result;
  const placeholders = ids.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT event_id, claim_status, COUNT(*) AS c FROM claims
       WHERE active = 1 AND event_id IN (${placeholders})
       GROUP BY event_id, claim_status`,
    )
    .all(...ids) as any[];
  const countsByEvent = new Map<string, ModalityCounts>();
  for (const row of rows) {
    const id = String(row.event_id);
    let counts = countsByEvent.get(id);
    if (!counts) {
      counts = { announced: 0, planned: 0, in_progress: 0, completed: 0, denied: 0, corrected: 0, unknown: 0 };
      countsByEvent.set(id, counts);
    }
    const status = String(row.claim_status || "unknown");
    if (status in counts) counts[status as keyof ModalityCounts] += Number(row.c || 0);
    else counts.unknown += Number(row.c || 0);
  }
  for (const [id, counts] of countsByEvent) {
    const summary = summarizeModalityCounts(counts);
    if (summary) result.set(id, summary);
  }
  return result;
}

export function searchPersistedEvents(
  query: string,
  limit = 40,
  offset = 0,
): PersistedEventRow[] {
  if (NO_PERSIST) return [];
  const db = openDatabase();
  try {
    const q = String(query || "").trim();
    const sql = q
      ? `SELECT id, title, summary, state, first_seen_at, last_changed_at,
                article_count, source_count, independent_source_count, updated_at
         FROM events WHERE active = 1 AND title LIKE ? ESCAPE '\\'
         ORDER BY last_changed_at DESC, id ASC
         LIMIT ? OFFSET ?`
      : `SELECT id, title, summary, state, first_seen_at, last_changed_at,
                article_count, source_count, independent_source_count, updated_at
         FROM events WHERE active = 1
         ORDER BY last_changed_at DESC, id ASC
         LIMIT ? OFFSET ?`;
    const escaped = q.replace(/[\\%_]/g, (char) => `\\${char}`);
    const rows = (
      q
        ? db.prepare(sql).all(`%${escaped}%`, Math.max(1, Math.min(100, limit)), Math.max(0, offset))
        : db.prepare(sql).all(Math.max(1, Math.min(100, limit)), Math.max(0, offset))
    ) as any[];
    const wordingById = eventWordingMap(
      db,
      rows.map((row) => String(row.id)),
    );
    return rows.map((row) => ({
      id: String(row.id),
      title: String(row.title || ""),
      summary: String(row.summary || ""),
      state: String(row.state || "new"),
      firstSeenAt: String(row.first_seen_at || ""),
      lastChangedAt: String(row.last_changed_at || ""),
      articleCount: Number(row.article_count || 0),
      sourceCount: Number(row.source_count || 0),
      independentSourceCount: Number(row.independent_source_count || 0),
      updatedAt: String(row.updated_at || ""),
      wording: wordingById.get(String(row.id)) || null,
    }));
  } finally {
    db.close();
  }
}

export interface EventOverview {
  /** 事件库仍在跟踪的事件总数（累计） */
  totalEvents: number;
  /** 窗口内首次出现的事件数；等于趋势柱子之和 */
  newEvents: number;
  /** 窗口内发生过「首次出现之后更新」的事件数（可能与新增重合） */
  changedEvents: number;
  /** 窗口天数，明确上面两个数的口径 */
  windowDays: number;
  /** 今日（北京时间）首次出现的事件数 = 趋势图今天的柱子 */
  todayNew: number;
  /** 事件库最早一条事件的首次出现日（北京时间，YYYY-MM-DD）；事件库从那天才开始有完整记录 */
  coverageStart?: string;
  /** 按事件首次出现日（北京时间）统计的最近 days 天趋势 */
  trend: Array<{ date: string; count: number }>;
}

/**
 * 首页事件概览（3.0 增量）：直接读事件库，与事件档案同一份数据。
 * 早期首页用客户端近窗语料现算，独立事件数只有全库的一部分；这里以落库事件为准。
 */
export function eventOverviewFromDb(days = 7): EventOverview {
  const span = Math.max(1, Math.min(30, Math.floor(Number(days) || 7)));
  if (NO_PERSIST) {
    return { totalEvents: 0, newEvents: 0, changedEvents: 0, windowDays: span, todayNew: 0, trend: [] };
  }
  const db = openDatabase();
  try {
    const total = Number(
      (db.prepare(`SELECT COUNT(*) AS n FROM events WHERE active = 1`).get() as any)?.n || 0,
    );
    // 以北京时间的自然日为窗口边界（与趋势图一致），再换算成 UTC ISO 供数据库比较。
    const beijingNow = new Date(Date.now() + 8 * 3600 * 1000);
    const year = beijingNow.getUTCFullYear();
    const month = beijingNow.getUTCMonth();
    const date = beijingNow.getUTCDate();
    const windowStartIso = new Date(Date.UTC(year, month, date - (span - 1)) - 8 * 3600 * 1000).toISOString();
    const todayStartIso = new Date(Date.UTC(year, month, date) - 8 * 3600 * 1000).toISOString();

    const newInWindow = Number(
      (db
        .prepare(`SELECT COUNT(*) AS n FROM events WHERE active = 1 AND julianday(first_seen_at) >= julianday(?)`)
        .get(windowStartIso) as any)?.n || 0,
    );
    const todayNew = Number(
      (db
        .prepare(`SELECT COUNT(*) AS n FROM events WHERE active = 1 AND julianday(first_seen_at) >= julianday(?)`)
        .get(todayStartIso) as any)?.n || 0,
    );
    // 有变化：窗口内发生过「首次出现之后的更新」。它可以是新事件，也可以是旧事件的新进展，
    // 与「新增」不是互斥关系，两个数字都各自如实计数。
    const changedInWindow = Number(
      (db
        .prepare(
          `SELECT COUNT(*) AS n FROM events
           WHERE active = 1
             AND julianday(last_changed_at) >= julianday(?)
             AND julianday(last_changed_at) > julianday(first_seen_at) + 0.0001`,
        )
        .get(windowStartIso) as any)?.n || 0,
    );

    const rows = db
      .prepare(
        `SELECT date(first_seen_at, '+8 hours') AS day, COUNT(*) AS n
         FROM events WHERE active = 1 AND first_seen_at IS NOT NULL
         GROUP BY day`,
      )
      .all() as any[];
    const counts = new Map(rows.map((row) => [String(row.day), Number(row.n || 0)]));
    // 事件库的覆盖起点：所有事件最早一次首次出现。若它就在窗口内，
    // 「事件库总数」和「窗口新增」相等是数据事实（库里没有更早的历史），不是重复计数。
    const coverageStartRow = db
      .prepare(
        `SELECT date(MIN(first_seen_at), '+8 hours') AS day FROM events WHERE active = 1`,
      )
      .get() as any;
    const coverageStart = coverageStartRow?.day ? String(coverageStartRow.day) : undefined;
    const trend: EventOverview["trend"] = [];
    for (let offset = span - 1; offset >= 0; offset -= 1) {
      const day = new Date(Date.UTC(year, month, date - offset));
      const key = day.toISOString().slice(0, 10);
      trend.push({ date: key, count: counts.get(key) || 0 });
    }
    return {
      totalEvents: total,
      newEvents: newInWindow,
      changedEvents: changedInWindow,
      windowDays: span,
      todayNew,
      coverageStart,
      trend,
    };
  } finally {
    db.close();
  }
}

/** 某篇文章当前所属的活跃事件（按最近变化取一条）；无归属返回 null。 */
export function findEventByArticle(articleId: string): PersistedEventRow | null {
  if (NO_PERSIST) return null;
  const db = openDatabase();
  try {
    const row = db
      .prepare(
        `SELECT e.id, e.title, e.summary, e.state, e.first_seen_at, e.last_changed_at,
                e.article_count, e.source_count, e.independent_source_count, e.updated_at
         FROM event_articles ea
         JOIN events e ON e.id = ea.event_id AND e.active = 1
         WHERE ea.article_id = ?
         ORDER BY e.last_changed_at DESC, e.id ASC
         LIMIT 1`
      )
      .get(articleId) as any;
    if (!row) return null;
    return {
      id: String(row.id),
      title: String(row.title || ""),
      summary: String(row.summary || ""),
      state: String(row.state || "new"),
      firstSeenAt: String(row.first_seen_at || ""),
      lastChangedAt: String(row.last_changed_at || ""),
      articleCount: Number(row.article_count || 0),
      sourceCount: Number(row.source_count || 0),
      independentSourceCount: Number(row.independent_source_count || 0),
      updatedAt: String(row.updated_at || ""),
    };
  } finally {
    db.close();
  }
}

/** 事件是否仍为活跃快照（退役事件只在管理台按 id 可查，用户侧不展示）。 */
export function isActiveEvent(id: string): boolean {
  if (NO_PERSIST) return false;
  const db = openDatabase();
  try {
    const row = db.prepare(`SELECT active FROM events WHERE id = ?`).get(id) as any;
    return Number(row?.active || 0) === 1;
  } finally {
    db.close();
  }
}

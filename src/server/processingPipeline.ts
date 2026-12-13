/**
 * 处理状态服务端（3.0.2）：把「已采集 → 已形成事件档案」的七级状态
 * 从数据库现有字段推导出来，供情报中心展示与队列重试使用。
 *
 * 只读推导，不新增表、不写库；唯一写操作是 retryArticleExtraction：
 * 重新抓取原文正文并写回文章的 content / contentBasis（与 /api/fetch-article 同一套抓取）。
 */
import fs from "node:fs";
import { databaseFile, openDatabase } from "./database/connection";
import { NO_PERSIST } from "./settings";
import {
  PROCESSING_STAGE_KEYS,
  PROCESSING_STAGES,
  deriveArticleProcessingState,
  type ArticleProcessingFacts,
  type ArticleProcessingState,
  type ProcessingStageKey,
} from "../utils/processingPipeline";
import { EVENT_PERSIST_WINDOW_DAYS } from "../utils/eventPersistence";
import { VERBATIM_VERIFICATION_VALUES } from "../shared/judgmentVocabulary";
import { applyEvidenceGate } from "./evidenceGate";

const VERBATIM_VERIFICATIONS = VERBATIM_VERIFICATION_VALUES;
const BODY_MIN_CHARS = 400;

interface ArticleFlagRow {
  id: string;
  source_name: string;
  sort_time: number;
  published_at: string | null;
  content_length: number;
  content_basis: string | null;
  has_seven: number;
  has_ai: number;
  event_id: string | null;
  event_articles: number;
  independent_sources: number;
  verified_evidence: number;
  event_claims: number;
  event_timeline: number;
  outside_window: number;
}

/**
 * 维护正文统计快照（3.0.7）。正常写库路径会维护 article_content_stats，
 * 这里兜底处理外部脚本直接写库留下的空缺：只有缺行时才解析 payload，
 * 补齐后主查询就完全不必读 250MB 的 payload。
 * 同时清掉文章已删除却留下的幽灵行——否则以该表为驱动表的队列会把额度
 * 全花在 not_found 上（实测生产副本 3843 条幽灵，占表的 75%）。
 * 导出是为了让单测能直接验证幽灵清理。
 */
export function ensureContentStats(): void {
  if (!fs.existsSync(databaseFile())) return;
  const db = openDatabase();
  // —— 幽灵行清理（2026-12-12 实测的必要修复）——
  // 快照表按 article_id 存，文章被保留策略删掉时这里不会跟着删：
  // 生产副本实测 articles 1249 篇，而 article_content_stats 有 5092 行，其中
  // **3843 行的文章早已不存在**。而 flagRows() 刻意以快照表为驱动表（不碰 articles），
  // 于是「待补正文」报 5087 篇、队列前排排的全是不存在的 id ——
  // retryArticleExtraction 对它们只会返回 not_found，把每轮 45 秒的额度白白烧光。
  // 这解释了上游为什么长期零进展：正文补全即使跑起来，也是在对着幽灵排队。
  // 只取 articles.id（TEXT 主键有 sqlite_autoindex），不会把 payload 页读进来。
  try {
    const orphan = db.prepare(
      `DELETE FROM article_content_stats
       WHERE article_id NOT IN (SELECT id FROM articles)`
    );
    const removed = Number(orphan.run().changes || 0);
    if (removed > 0) console.log(`[processing] 清理正文快照幽灵行 ${removed} 条（文章已不存在）`);
  } catch (error) {
    console.error("[processing] 正文快照清理失败，队列可能包含已删除文章：", error);
  }
  // 注意：这里不能 db.close()——补齐与统计还要用同一个连接，函数末尾统一关闭。
  try {
    const missing = db
      .prepare(
        `SELECT COUNT(*) AS c FROM articles a
         LEFT JOIN article_content_stats s ON s.article_id = a.id
         WHERE s.article_id IS NULL`
      )
      .get() as { c: number };
    if (!Number(missing?.c || 0)) return;
    const rows = db
      .prepare(
        `SELECT a.id AS id, a.payload AS payload, COALESCE(a.payload_hash, '') AS payload_hash,
                a.sort_time AS sort_time, a.source_name AS source_name, a.published_at AS published_at
         FROM articles a LEFT JOIN article_content_stats s ON s.article_id = a.id
         WHERE s.article_id IS NULL`
      )
      .all() as Array<{
      id: string;
      payload: string;
      payload_hash: string;
      sort_time: number;
      source_name: string;
      published_at: string | null;
    }>;
    const insert = db.prepare(
      `INSERT INTO article_content_stats
         (article_id, payload_hash, content_length, content_basis, has_seven,
          sort_time, source_name, published_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(article_id) DO UPDATE SET
         payload_hash = excluded.payload_hash,
         content_length = excluded.content_length,
         content_basis = excluded.content_basis,
         has_seven = excluded.has_seven,
         sort_time = excluded.sort_time,
         source_name = excluded.source_name,
         published_at = excluded.published_at,
         updated_at = excluded.updated_at`
    );
    const now = new Date().toISOString();
    for (const row of rows) {
      let parsed: any = null;
      try {
        parsed = JSON.parse(row.payload);
      } catch {
        parsed = null;
      }
      insert.run(
        row.id,
        row.payload_hash,
        String(parsed?.content || "").length,
        String(parsed?.contentBasis || ""),
        parsed?.sevenElements ? 1 : 0,
        Number(row.sort_time || 0),
        String(row.source_name || ""),
        row.published_at || null,
        now
      );
    }
  } catch {
    // 快照表不可用时退化为「正文为 0 字」，不阻塞统计。
  }

}

function flagRows(limit?: number, articleId?: string): ArticleFlagRow[] {
  if (!fs.existsSync(databaseFile())) return [];
  const db = openDatabase();
  try {
    const where = articleId ? `WHERE s.article_id = ?` : "";
    const WINDOW_CUTOFF_MS = Date.now() - EVENT_PERSIST_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    // 以 article_content_stats 为驱动表，整条查询不碰 articles 表：
    // SQLite 按行存储，只要扫描 articles（哪怕只取 title），就会把 250MB
    // 的 payload 页从磁盘读进来；磁盘一紧张，一次统计要等 20 秒以上。
    // 快照表只有几 MB，缺行由 ensureContentStats() 在统计前补齐。
    const sql = `
      SELECT
        s.article_id AS id,
        s.source_name AS source_name,
        s.sort_time AS sort_time,
        s.published_at AS published_at,
        s.content_length AS content_length,
        NULLIF(s.content_basis, '') AS content_basis,
        s.has_seven AS has_seven,
        CASE WHEN s.has_seven = 1
              OR EXISTS (SELECT 1 FROM article_analyses aa WHERE aa.article_id = s.article_id)
          THEN 1 ELSE 0 END AS has_ai,
        ev.id AS event_id,
        COALESCE(ev.article_count, 0) AS event_articles,
        COALESCE(ev.independent_source_count, 0) AS independent_sources,
        COALESCE((
          SELECT COUNT(*) FROM evidence v
          WHERE v.event_id = ev.id AND v.active = 1
            AND v.verification IN ('${VERBATIM_VERIFICATIONS.join("','")}')
        ), 0) AS verified_evidence,
        CASE WHEN EXISTS (SELECT 1 FROM claims c WHERE c.event_id = ev.id AND c.active = 1) THEN 1 ELSE 0 END AS event_claims,
        CASE WHEN EXISTS (SELECT 1 FROM event_timeline t WHERE t.event_id = ev.id AND t.active = 1) THEN 1 ELSE 0 END AS event_timeline,
        CASE WHEN s.sort_time > 0 AND s.sort_time < ${WINDOW_CUTOFF_MS} THEN 1 ELSE 0 END AS outside_window
      FROM article_content_stats s
      LEFT JOIN (
        SELECT ea.article_id, e.id, e.article_count, e.independent_source_count
        FROM event_articles ea
        JOIN events e ON e.id = ea.event_id AND e.active = 1
      ) ev ON ev.article_id = s.article_id
      ${where}
      ORDER BY s.sort_time DESC
      ${limit ? `LIMIT ${Math.max(1, Math.min(500, Math.floor(limit)))}` : ""}
    `;
    const statement = db.prepare(sql);
    return (articleId ? statement.all(articleId) : statement.all()) as unknown as ArticleFlagRow[];
  } finally {
    db.close();
  }
}

function factsOf(row: ArticleFlagRow): ArticleProcessingFacts {
  return {
    contentLength: Number(row.content_length || 0),
    contentBasis: row.content_basis || undefined,
    hasSevenElements: Boolean(row.has_seven),
    eventId: row.event_id,
    eventArticleCount: Number(row.event_articles || 0),
    eventIndependentSourceCount: Number(row.independent_sources || 0),
    verifiedEvidenceCount: Number(row.verified_evidence || 0),
    hasAiAnalysis: Boolean(row.has_ai),
    eventHasClaims: Boolean(row.event_claims),
    eventHasTimeline: Boolean(row.event_timeline),
    outsideEventWindow: Boolean(row.outside_window),
  };
}

type QueueCandidate = ProcessingQueueItem & {
  sortTime: number;
  importance: number;
  /** 近 48 小时内的新稿：优先补正文，让当天看到的报道尽量是全文 */
  fresh: boolean;
  /** 所属事件尚未有任何全文篇：优先点亮新事件，避免同一事件重复补多篇转载 */
  eventNeedsPrimaryBody: boolean;
};

/**
 * 全库状态缓存（3.0.7）：一次全表推导的耗时几乎全在逐行 json_extract
 * 解析 payload（14k 篇约 4 秒，内存紧张走 swap 时更久）。情报中心挂载时
 * 会同时请求汇总和队列，等于把同一份扫描做两遍。
 * 这里把两者合并成一次扫描，只缓存汇总数字和队列前 100 条（队列接口
 * 最多也只要 100 条），不缓存全部文章对象——2G 小机器上省几十兆内存。
 * 补正文/重试写入后立即失效，下次刷新拿到新数字。
 */
const SURVEY_TTL_MS = 5 * 60_000;
const QUEUE_CACHE_SIZE = 100;

interface Survey {
  at: number;
  summary: ProcessingSummary;
  pendingTop: QueueCandidate[];
  totalPending: number;
  coolingDown: number;
  /** 正文过短（快讯类）的文章数：视为「正文不适用」，一年内不重试。 */
  shortBody: number;
}

let surveyCache: Survey | null = null;

export function invalidateProcessingCache(): void {
  surveyCache = null;
}

/**
 * 队列排序：近 48 小时的新稿整体优先（它们的正文直接影响今天的 Daily Brief），
 * 同层内尚未拥有全文篇的事件代表篇优先（点亮更多独立事件），
 * 再次按事件报道数/独立来源数优先，最后按时间新。
 * 返回 true 表示 a 排在 b 前面。
 */
export const FRESH_BODY_WINDOW_MS = 48 * 60 * 60 * 1000;
export function ranksBodyQueueCandidate(
  a: Pick<QueueCandidate, "fresh" | "eventNeedsPrimaryBody" | "importance" | "sortTime">,
  b: Pick<QueueCandidate, "fresh" | "eventNeedsPrimaryBody" | "importance" | "sortTime">
): boolean {
  if (a.fresh !== b.fresh) return a.fresh;
  if (a.eventNeedsPrimaryBody !== b.eventNeedsPrimaryBody) return a.eventNeedsPrimaryBody;
  return a.importance > b.importance || (a.importance === b.importance && a.sortTime > b.sortTime);
}
const ranksBefore = ranksBodyQueueCandidate;

/** 单篇文章的处理状态（详情页状态条用）。 */
export function getArticleProcessingState(
  articleId: string
): { title: string; sourceName: string; state: ArticleProcessingState } | null {
  ensureContentStats();
  const rows = flagRows(1, articleId);
  const row = rows[0];
  if (!row) return null;
  return {
    title: articleMetaForIds([articleId])[articleId]?.title || "",
    sourceName: String(row.source_name || ""),
    state: deriveArticleProcessingState(factsOf(row)),
  };
}

export interface ProcessingSummary {
  generatedAt: string;
  totalArticles: number;
  /** 每一级"停留"的文章数（即连续达成的最高一级）。 */
  stageCounts: Record<ProcessingStageKey, number>;
  stages: Array<{
    key: ProcessingStageKey;
    label: string;
    hint: string;
    nextAction: string;
    count: number;
    /** 至少达成这一级的文章数（含更高阶段）。 */
    reachedCount: number;
  }>;
  /** 只有 RSS 摘要、正文未抓到的文章数。 */
  rssOnlyCount: number;
  /** 已归入事件且独立来源 ≥2 的文章数。 */
  crossSourceCount: number;
  note: string;
}

/** 一次扫描同时算出汇总与队列前 100 条，5 分钟内复用。 */
function survey(): Survey {
  if (surveyCache && Date.now() - surveyCache.at < SURVEY_TTL_MS) return surveyCache;

  ensureContentStats();
  const rows = flagRows();
  const stageCounts = Object.fromEntries(PROCESSING_STAGE_KEYS.map((key) => [key, 0])) as Record<
    ProcessingStageKey,
    number
  >;
  const reached = Object.fromEntries(PROCESSING_STAGE_KEYS.map((key) => [key, 0])) as Record<
    ProcessingStageKey,
    number
  >;
  let rssOnly = 0;
  let crossSource = 0;
  let totalPending = 0;
  let coolingDown = 0;
  let shortBody = 0;
  const pendingTop: QueueCandidate[] = [];
  const ledger = retryLedger();
  const now = Date.now();
  const eventsWithBody = new Set<string>();
  for (const row of rows) {
    const f = factsOf(row);
    if (f.eventId && (f.contentLength >= BODY_MIN_CHARS || f.contentBasis === "full_article")) {
      eventsWithBody.add(f.eventId);
    }
  }

  for (const row of rows) {
    const facts = factsOf(row);
    const state = deriveArticleProcessingState(facts);
    stageCounts[state.stage] += 1;
    for (let i = 0; i <= state.stageIndex; i += 1) reached[PROCESSING_STAGE_KEYS[i]] += 1;
    if (facts.contentLength < BODY_MIN_CHARS && facts.contentBasis !== "full_article") rssOnly += 1;
    if (facts.eventIndependentSourceCount >= 2) crossSource += 1;

    if (state.stage === "archived" || state.blockedAt !== "body") continue;
    // 失败过的文章先进冷却，避免每轮重复打同一个死链。
    // 「正文过短」是终局：快讯类页面（36kr newsflash 等）本来就只有一两百字，
    // 再多抓也不会变长。按「正文不适用」处理，一年内不再重试，
    // 把每晚有限的补正文额度让给真正的长文和新稿。
    const last = ledger.get(String(row.id));
    if (last && !last.ok) {
      const cooldown = last.reason === "too_short" ? SHORT_BODY_COOLDOWN_MS : RETRY_COOLDOWN_MS;
      if (now - last.at < cooldown) {
        if (last.reason === "too_short") shortBody += 1;
        else coolingDown += 1;
        continue;
      }
    }
    totalPending += 1;
    const candidate: QueueCandidate = {
      id: String(row.id),
      // 标题不在主扫描里取（那要对 14k 篇逐行解析 payload），
      // 入队后只为前 100 条补一次标题。见下方 articleMetaForIds。
      title: "",
      sourceName: String(row.source_name || ""),
      publishedAt: row.published_at || null,
      sourceUrl: "",
      stage: state.stage,
      stageLabel: PROCESSING_STAGES[state.stageIndex]?.label || state.stage,
      blockedAt: state.blockedAt,
      blockedReason: state.blockedReason,
      retryable: state.retryable,
      sortTime: Number(row.sort_time || 0),
      // 优先补重要事件里的报道：事件报道越多、独立来源越多越优先。
      importance: facts.eventArticleCount * 10 + facts.eventIndependentSourceCount * 20,
      fresh: Number(row.sort_time || 0) >= now - FRESH_BODY_WINDOW_MS,
      eventNeedsPrimaryBody: !facts.eventId || !eventsWithBody.has(facts.eventId),
    };
    const full = pendingTop.length >= QUEUE_CACHE_SIZE;
    if (full && !ranksBefore(candidate, pendingTop[pendingTop.length - 1])) continue;
    if (full) pendingTop.pop();
    let insertAt = pendingTop.length;
    while (insertAt > 0 && ranksBefore(candidate, pendingTop[insertAt - 1])) insertAt -= 1;
    pendingTop.splice(insertAt, 0, candidate);
  }

  const meta = articleMetaForIds(pendingTop.map((item) => item.id));
  for (const item of pendingTop) {
    item.title = meta[item.id]?.title || "（无标题）";
    item.sourceUrl = meta[item.id]?.url || "";
  }

  const summary: ProcessingSummary = {
    generatedAt: new Date().toISOString(),
    totalArticles: rows.length,
    stageCounts,
    stages: PROCESSING_STAGES.map((stage) => ({
      key: stage.key,
      label: stage.label,
      hint: stage.hint,
      nextAction: stage.nextAction,
      count: stageCounts[stage.key],
      reachedCount: reached[stage.key],
    })),
    rssOnlyCount: rssOnly,
    crossSourceCount: crossSource,
    note: "状态由入库数据实时推导：正文按字数、事实按七要素、来源按事件归档、核验按逐字证据，不预留「已完成」占位。",
  };

  surveyCache = { at: Date.now(), summary, pendingTop, totalPending, coolingDown, shortBody };
  return surveyCache;
}

export function getProcessingSummary(): ProcessingSummary {
  return survey().summary;
}

export interface ProcessingQueueItem {
  id: string;
  title: string;
  sourceName: string;
  publishedAt: string | null;
  sourceUrl: string;
  stage: ProcessingStageKey;
  stageLabel: string;
  blockedAt: ProcessingStageKey | null;
  blockedReason: string;
  retryable: boolean;
}

export function getProcessingQueue(limit = 20): {
  items: ProcessingQueueItem[];
  totalPending: number;
  coolingDown: number;
  shortBody: number;
  note: string;
} {
  const state = survey();
  const items = state.pendingTop.slice(0, Math.max(1, Math.min(100, limit)));
  const { coolingDown, shortBody } = state;
  const parts = ["队列只列「正文尚未提取」的文章"];
  if (coolingDown > 0) parts.push(`另有 ${coolingDown} 篇 24 小时内抓取失败，冷却后再试`);
  if (shortBody > 0) parts.push(`${shortBody} 篇快讯正文过短，按「不适用」归档，一年内不再重试`);
  parts.push("近 48 小时新稿优先，其次事件内报道多的优先");
  return {
    items: items.map(({ sortTime, importance, fresh, ...rest }) => rest),
    totalPending: state.totalPending,
    coolingDown,
    shortBody,
    note: `${parts.join("；")}。`,
  };
}

/**
 * 正文补抓失败台账（3.0.6）。
 * 失败过的文章在冷却期内不再参与批量补正文，避免每轮都去打同一个死链；
 * 单篇手动重试不受冷却限制。台账只记结果，不改文章内容。
 */
export const RETRY_COOLDOWN_MS = 24 * 60 * 60 * 1000;
/**
 * 正文过短的页面（快讯类，如 36kr newsflash）按「正文不适用」处理：
 * 一年内不再重试。这类页面不会变长，留着每天排队只是浪费抓取额度；
 * 人工单篇重试不受冷却限制。
 */
export const SHORT_BODY_COOLDOWN_MS = 365 * 24 * 60 * 60 * 1000;

export interface RetryLedgerEntry {
  ok: boolean;
  at: number;
  reason: string;
}

export function retryLedger(): Map<string, RetryLedgerEntry> {
  const map = new Map<string, RetryLedgerEntry>();
  if (!fs.existsSync(databaseFile())) return map;
  const db = openDatabase();
  try {
    const rows = db
      .prepare(`SELECT article_id, last_ok, last_reason, last_attempt_at FROM processing_retries`)
      .all() as Array<{ article_id: string; last_ok: number; last_reason: string; last_attempt_at: string }>;
    for (const row of rows) {
      map.set(String(row.article_id), {
        ok: Boolean(row.last_ok),
        at: Date.parse(row.last_attempt_at) || 0,
        reason: String(row.last_reason || ""),
      });
    }
  } catch {
    // 旧库没有这张表时不阻塞队列。
  } finally {
    db.close();
  }
  return map;
}

function recordRetryOutcome(articleId: string, ok: boolean, reason: string): void {
  invalidateProcessingCache();
  if (NO_PERSIST) return;
  const db = openDatabase();
  try {
    db.prepare(
      `INSERT INTO processing_retries (article_id, attempts, last_reason, last_ok, last_attempt_at)
       VALUES (?, 1, ?, ?, ?)
       ON CONFLICT(article_id) DO UPDATE SET
         attempts = attempts + 1,
         last_reason = excluded.last_reason,
         last_ok = excluded.last_ok,
         last_attempt_at = excluded.last_attempt_at`
    ).run(articleId, reason.slice(0, 120), ok ? 1 : 0, new Date().toISOString());
  } finally {
    db.close();
  }
}

/** 按 id 补标题和原文链接：只解析这几篇的 payload（队列最多 100 条）。 */
function articleMetaForIds(ids: string[]): Record<string, { title: string; url: string }> {
  const map: Record<string, { title: string; url: string }> = {};
  if (!ids.length || !fs.existsSync(databaseFile())) return map;
  const db = openDatabase();
  try {
    const placeholders = ids.map(() => "?").join(",");
    const rows = db
      .prepare(
        `SELECT id,
                COALESCE(json_extract(payload, '$.title'), '') AS title,
                COALESCE(json_extract(payload, '$.sourceUrl'), '') AS url
         FROM articles WHERE id IN (${placeholders})`
      )
      .all(...ids) as Array<{ id: string; title: string; url: string }>;
    for (const row of rows) map[row.id] = { title: row.title || "", url: row.url || "" };
    return map;
  } finally {
    db.close();
  }
}

export interface BackfillBatchResult {
  ok: boolean;
  attempted: number;
  succeeded: number;
  failed: number;
  stoppedByBudget: boolean;
  remaining: number;
  items: Array<{ id: string; ok: boolean; chars?: number; reason?: string; message: string }>;
  elapsedMs: number;
}

/**
 * 批量补正文：按队列顺序逐篇抓取，串行执行、每篇之间留出间隔，
 * 超时或批次用完即停，避免把 2G 小机器压垮。
 * 每篇只写自己的 content / contentBasis，不触发 AI、不改事件。
 */
export async function backfillArticleBodies(options: { limit?: number; budgetMs?: number } = {}): Promise<BackfillBatchResult> {
  const startedAt = Date.now();
  const limit = Math.max(1, Math.min(10, Math.floor(options.limit || 5)));
  // 上限 45 秒：nginx 对本站的 proxy_read_timeout 是 60 秒，留出抓取收尾的余量，
  // 超过 60 秒的请求会被网关直接 504，前端拿到错误但后台还在跑。
  const budgetMs = Math.max(5_000, Math.min(45_000, Math.floor(options.budgetMs || 40_000)));
  const queue = getProcessingQueue(limit + 20);
  const ids = queue.items.slice(0, limit).map((item) => item.id);
  const items: BackfillBatchResult["items"] = [];
  let stoppedByBudget = false;

  for (let index = 0; index < ids.length; index += 1) {
    if (Date.now() - startedAt > budgetMs) {
      stoppedByBudget = true;
      break;
    }
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, 500));
    const id = ids[index];
    // 单篇硬超时：抓取层已有 DNS / 连接 / 空闲超时，这里再兜一层，
    // 保证任何未知的挂死路径都不会让整批请求超过 nginx 的 60 秒并把服务端锁卡住。
    // 单篇上限 12 秒（与抓取层默认超时一致）：19 日实测 20 秒上限会让一批拖到 65 秒。
    const remainingMs = budgetMs - (Date.now() - startedAt);
    if (remainingMs < 4_000) {
      stoppedByBudget = true;
      break;
    }
    const perItemMs = Math.min(12_000, remainingMs);
    try {
      const result = await Promise.race([
        retryArticleExtraction(id),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`单篇抓取超过 ${perItemMs} 毫秒未返回`)), perItemMs).unref?.()
        ),
      ]);
      items.push({
        id,
        ok: result.ok,
        chars: result.chars,
        reason: result.reason,
        message: result.message,
      });
    } catch (error: any) {
      const message = String(error?.message || error).slice(0, 120);
      items.push({
        id,
        ok: false,
        reason: /超过.*毫秒未返回/.test(message) ? "timeout" : "fetch_failed",
        message,
      });
    }
  }

  const attempted = items.length;
  const succeeded = items.filter((item) => item.ok).length;
  return {
    ok: true,
    attempted,
    succeeded,
    failed: attempted - succeeded,
    stoppedByBudget,
    remaining: Math.max(0, queue.totalPending - succeeded),
    items,
    elapsedMs: Date.now() - startedAt,
  };
}

export interface RetryResult {
  ok: boolean;
  reason?: "not_found" | "no_source_url" | "fetch_failed" | "too_short" | "persist_disabled";
  message: string;
  chars?: number;
  httpStatus?: number;
  contentBasis?: string;
  /** 入库闸门的对齐结果：命中几条、待核验几条、升档几行证据 */
  gate?: { aligned: number; deferred: number; rowsUpdated: number };
}

/**
 * 重新抓取一篇卡在「已采集」的文章的正文。
 * 只改这篇文章的 content / contentBasis，不改事件、不做 AI 调用；
 * 过程记入审计日志（actor 由路由传入）。
 */
export async function retryArticleExtraction(articleId: string): Promise<RetryResult> {
  if (NO_PERSIST) {
    return { ok: false, reason: "persist_disabled", message: "当前为不落盘模式，抓到的正文不会保存。" };
  }
  const { serverCorpus, persistCorpus } = await import("./corpus");
  const { inspectSourceDeduplicated } = await import("./sourceVerification");
  const article = serverCorpus.find((item: any) => String(item?.id) === String(articleId));
  if (!article) {
    // 队列里有已删除文章的残留快照时，顺手把它请出队列，下一轮不再占额度。
    try {
      const db = openDatabase();
      try {
        db.prepare("DELETE FROM article_content_stats WHERE article_id = ?").run(String(articleId));
      } finally {
        db.close();
      }
    } catch {
      /* 清理失败不影响本次结果 */
    }
    return { ok: false, reason: "not_found", message: "文章不在当前语料库里。" };
  }
  const sourceUrl = String(article.sourceUrl || "").trim();
  if (!/^https?:\/\//i.test(sourceUrl)) {
    recordRetryOutcome(articleId, false, "no_source_url");
    return { ok: false, reason: "no_source_url", message: "这篇没有可抓取的原文链接。" };
  }
  let pageText = "";
  let httpStatus: number | undefined;
  let inspection: Awaited<ReturnType<typeof inspectSourceDeduplicated>> | null = null;
  try {
    const inspected = await inspectSourceDeduplicated(sourceUrl, "");
    inspection = inspected;
    pageText = String(inspected?.pageText || "").trim();
    httpStatus = Number(inspected?.httpStatus || 0) || undefined;
  } catch (error: any) {
    recordRetryOutcome(articleId, false, "fetch_failed");
    return {
      ok: false,
      reason: "fetch_failed",
      message: `抓取失败：${String(error?.message || error).slice(0, 120)}`,
    };
  }
  if (pageText.length < BODY_MIN_CHARS) {
    recordRetryOutcome(articleId, false, "too_short");
    return {
      ok: false,
      reason: "too_short",
      message: `抓到的正文只有 ${pageText.length} 字，不足 ${BODY_MIN_CHARS} 字，保持"仅摘要"状态。`,
      chars: pageText.length,
      httpStatus,
    };
  }
  article.content = pageText.slice(0, 40_000);
  article.contentBasis = "full_article";
  // 入库闸门：正文已经在手里，当场判定引文是否逐字命中，
  // 不留到下一次调度（6 小时）再把同一个 URL 重抓一遍。
  let gate: { aligned: number; deferred: number; rowsUpdated: number } | undefined;
  try {
    const result = applyEvidenceGate(article, inspection, { checkedBy: "ingest" });
    gate = {
      aligned: result.outcome.aligned.length,
      deferred: result.outcome.deferred.length,
      rowsUpdated: result.rowsUpdated,
    };
  } catch (error) {
    console.error("[gate] 正文抓取后的引文对齐失败：", error);
  }
  persistCorpus();
  recordRetryOutcome(articleId, true, "ok");
  return {
    ok: true,
    message:
      `已抓取正文 ${pageText.length} 字，处理状态推进到"已提取正文"。` +
      (gate?.aligned
        ? `入库对齐：${gate.aligned} 条引文逐字命中（升档 ${gate.rowsUpdated} 行证据）。`
        : gate
          ? `入库对齐：${gate.deferred} 条引文未在正文命中，等在线核验。`
          : ""),
    chars: pageText.length,
    httpStatus,
    contentBasis: "full_article",
    gate,
  };
}

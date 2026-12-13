import { ingestAllFeeds } from "./feeds";
import { appendFeedItems, pruneExternalCorpus, serverCorpus } from "./corpus";
import { feedUrls } from "./settings";
import {
  detectCorpusConflicts,
  persistCorpusEvents,
  recordAuditEvent,
  recordSourceRunResults,
  writeCoverageSnapshot,
  verifyPendingEvidence,
} from "./database";
import { annotateEnglishNews } from "./translate";
import { backfillArticleBodies } from "./processingPipeline";
import { buildEventBundles } from "../utils/decisionWorkflow";
import type { NewsArticle } from "../types";

const FEED_INTERVAL_MS = Number(process.env.FEED_INGEST_INTERVAL_MS || 6 * 60 * 60 * 1000);
const FEED_CLEANUP_MAX_AGE_DAYS = Number(process.env.FEED_CLEANUP_MAX_AGE_DAYS || 45);
/**
 * 每轮采集后补抓多少篇正文（0 = 关闭）。默认 8：按 6 小时一轮算每天 32 篇，
 * 与中文科技源的日均新增同量级，且单轮不超过 45 秒（nginx proxy_read_timeout 60 秒，
 * 2G 机器上批量抓取不能压过用户请求）。存量积压另用 scripts/backfill-bodies.ts 一次性补。
 */
const BODY_FETCH_PER_PASS = Number(process.env.FEED_BODY_FETCH_PER_PASS ?? 8);
const BODY_FETCH_BUDGET_MS = Math.max(5_000, Math.min(45_000, Number(process.env.FEED_BODY_FETCH_BUDGET_MS || 40_000)));

let running = false;

export async function runScheduledIngest(): Promise<{
  at: string;
  urls: string[];
  added: number;
  mergedSources: number;
  skipped: number;
  errors: string[];
  pruned: number;
  corpusSize: number;
  /** 本轮正文补全结果；关闭或异常时为 null */
  bodies?: { attempted: number; succeeded: number; failed: number; stoppedByBudget: boolean } | null;
}> {
  const urls = feedUrls();
  if (urls.length === 0) {
    return {
      at: new Date().toISOString(),
      urls,
      added: 0,
      mergedSources: 0,
      skipped: 0,
      errors: [],
      pruned: 0,
      corpusSize: 0,
    };
  }
  if (running) {
    return {
      at: new Date().toISOString(),
      urls,
      added: 0,
      mergedSources: 0,
      skipped: 0,
      errors: ["ingest already running"],
      pruned: 0,
      corpusSize: 0,
    };
  }
  running = true;
  try {
    const { items, result } = await ingestAllFeeds(urls);
    recordSourceRunResults(result.sourceResults);
    // 每次采集后刷新当天快照：观察期要的是真实逐日数据，不能事后补写。
    writeCoverageSnapshot();
    const stats = appendFeedItems(items, FEED_CLEANUP_MAX_AGE_DAYS, {
      urls: result.urls,
      errors: result.errors,
      dedupedSkipped: result.skipped,
      capped: result.capped,
      capPerSource: result.capPerSource,
      sourceResults: result.sourceResults,
    });
    const pruned = pruneExternalCorpus(FEED_CLEANUP_MAX_AGE_DAYS);
    // 正文补全（3.0.2 的七级状态里「已采集 → 已提取正文」这一跳）。
    // 这一步此前只有管理端按钮会调：调度器从不抓正文，所以生产库 1249 篇里
    // contentBasis=full_article 的是 0 篇 —— 逐字抽取分支（decisionWorkflow 要求
    // full_article）因此永远不触发，证据只能是摘要转述，入库闸门也无从生效。
    //
    // 必须放在 persistCorpusEvents 之前：事件快照会按 serverCorpus 现算聚类，
    // 而聚类缓存按数组长度记（本次采集若没新增文章，长度不变就是旧结果），
    // 先算事件再抓正文，这批正文要等到下一次有新材料进来才被看见。
    let bodyStats: { attempted: number; succeeded: number; failed: number; stoppedByBudget: boolean } | null = null;
    if (BODY_FETCH_PER_PASS > 0) {
      try {
        const result = await backfillArticleBodies({ limit: BODY_FETCH_PER_PASS, budgetMs: BODY_FETCH_BUDGET_MS });
        bodyStats = {
          attempted: result.attempted,
          succeeded: result.succeeded,
          failed: result.failed,
          stoppedByBudget: result.stoppedByBudget,
        };
        console.log(
          `[bodies] 正文补全: attempted=${result.attempted} ok=${result.succeeded} fail=${result.failed}${result.stoppedByBudget ? "（预算用完，下轮继续）" : ""} in ${result.elapsedMs}ms`
        );
      } catch (e) {
        console.error("body backfill failed:", e);
      }
    }
    // 事件快照落库：只覆盖最近窗口，成员变化全部留痕。
    // 必须放在采集与清理之后：persistCorpusEvents 会按 serverCorpus 现算一次聚类，
    // 事件聚类的缓存按数组身份记（decisionWorkflow 的 WeakMap）。若先算再采集，
    // 追加/清理会让这次计算作废，下一个用户请求（/api/decision-cases）要重算
    // 约 20 秒（2026-11-25 生产实测）。放到最后，用户请求直接命中缓存。
    try {
      const eventStats = persistCorpusEvents(serverCorpus, { actor: "scheduler" });
      console.log(
        `[events] persist: created=${eventStats.created} updated=${eventStats.updated} retired=${eventStats.retired} members+${eventStats.articleAdded} in ${eventStats.durationMs}ms`
      );
      const conflictStats = detectCorpusConflicts();
      console.log(
        `[events] conflicts: scanned=${conflictStats.events} withCandidates=${conflictStats.withCandidates} created=${conflictStats.created}`
      );
      // 有界后台核验：新产生的 linked 证据自动逐字比对来源页，不再只靠事后脚本。
      const verifyStats = await verifyPendingEvidence({
        limit: 120,
        concurrency: 4,
        includeBlockedWithinDays: 7,
      });
      console.log(
        `[evidence] verify: requested=${verifyStats.requested} verified=${verifyStats.quote_verified} notFound=${verifyStats.quote_not_found} tooShort=${verifyStats.quote_too_short} blocked=${verifyStats.blocked} in ${verifyStats.durationMs}ms`
      );
    } catch (e) {
      console.error("event persist failed:", e);
    }
    // 决策档案（/api/decision-cases）按全语料现算事件聚类，生产实测首次约 20 秒；
    // 采集后语料已变，若等用户请求时才算，第一位打开的用户要一直等。
    // 放到后台预热（延迟 1.5 秒，让本次采集先落库），后续用户请求直接命中缓存。
    if (serverCorpus.length > 0) {
      setTimeout(() => {
        try {
          const startedAt = Date.now();
          buildEventBundles(serverCorpus as NewsArticle[]);
          console.log(`[events] warmed decision cache in ${Date.now() - startedAt}ms`);
        } catch (e) {
          console.error("decision cache warm failed:", e);
        }
      }, 1500).unref?.();
    }
    const zhAnnotation = await annotateEnglishNews();
    recordAuditEvent({
      actor: "scheduler",
      action: "feeds.scheduled_ingest",
      entityType: "feed",
      entityId: result.urls.join(",").slice(0, 160),
      metadata: {
        added: stats.added,
        skipped: stats.skipped,
        errors: result.errors.length,
        pruned,
        zhTranslated: zhAnnotation.translated,
      },
    });
    return {
      at: result.at,
      urls: result.urls,
      added: stats.added,
      mergedSources: stats.mergedSources,
      skipped: stats.skipped,
      errors: result.errors,
      pruned,
      corpusSize: stats.corpusSize,
      bodies: bodyStats,
    };
  } finally {
    running = false;
  }
}

export function startFeedScheduler(): NodeJS.Timeout {
  // 启动即预热一次：避免打开应用时语料为空、还要等定时任务或手动摄取。
  void runScheduledIngest()
    .then((stats) => {
      console.log(
        `[feeds] boot ingest: added=${stats.added} skipped=${stats.skipped} pruned=${stats.pruned} corpus=${stats.corpusSize} errors=${stats.errors.length}`
      );
    })
    .catch((e) => console.error("boot feed ingest failed:", e));

  const timer = setInterval(() => {
    void runScheduledIngest().catch((e) =>
      console.error("scheduled feed ingest failed:", e)
    );
  }, FEED_INTERVAL_MS);
  timer.unref?.();
  return timer;
}

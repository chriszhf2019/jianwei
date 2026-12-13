import fs from "node:fs";
import { openDatabase } from "../src/server/database/connection";
import {
  VERIFIED_STATUSES,
  verifyEvidenceRows,
  type VerificationOutcome,
  type VerificationRow,
} from "../src/server/quoteVerification";
import {
  VERIFIABLE_STATUSES,
  archiveInspection,
  saveEvidenceVerification,
} from "../src/server/database/evidenceVerification";

/**
 * 逐字引文核验（3.0 验收 5.2.2 / A-EVD）。
 *
 * 判定规则与定时采集里的后台核验完全共用 src/server/quoteVerification.ts：
 * - quote_verified：来源页面正文/段落/标题元描述中能找到逐字引句；
 * - quote_not_found：正文已读取，但找不到该引句；
 * - quote_too_short：引句过短，无法判定；
 * - blocked：页面不可达/超时/被拦截/正文提取不完整，保留 linked，不冒充已核验。
 *
 * 用法：
 *   tsx scripts/verify-quotes.ts --limit=100
 *   tsx scripts/verify-quotes.ts --all --status=linked --concurrency=8 --batch=100 --out=report.json
 *   tsx scripts/verify-quotes.ts --event=evt_xxx
 *
 * 分批落库：每处理完 --batch 个 URL 就写一次库，断开后重跑会自动跳过已判定的行。
 */

function argValue(name: string, fallback = ""): string {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

function argNumber(name: string, fallback: number): number {
  const parsed = Number(argValue(name, ""));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

const LIMIT = argNumber("limit", 100);
const CONCURRENCY = Math.max(1, Math.min(12, argNumber("concurrency", 4)));
const BATCH = argNumber("batch", 100);
const EVENT = argValue("event", "").trim();
const OUT = argValue("out", "").trim();
const STATUS = argValue("status", "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const ALL = process.argv.includes("--all");

async function main(): Promise<void> {
  const started = Date.now();

  const db = openDatabase();
  // 默认状态集合取自服务端同一份常量，不再在脚本里各写一遍
  // （此前这里漏了 paraphrase，与调度器的选择器一起把证据环锁死）
  const statuses = STATUS.length ? STATUS : VERIFIABLE_STATUSES;
  const where = [
    "active = 1",
    "quote IS NOT NULL",
    "length(trim(quote)) > 0",
    "source_url LIKE 'http%'",
    `verification IN (${statuses.map(() => "?").join(",")})`,
  ];
  const params: any[] = [...statuses];
  if (EVENT) {
    where.push("event_id = ?");
    params.push(EVENT);
  }
  const limitSql = ALL ? "" : " LIMIT ?";
  if (!ALL) params.push(LIMIT);
  const rows = db
    .prepare(
      `SELECT id, event_id, source_url, quote, article_id, verification AS prior_status
       FROM evidence
       WHERE ${where.join(" AND ")}
       ORDER BY event_id ASC, id ASC${limitSql}`
    )
    .all(...params) as unknown as VerificationRow[];
  db.close();

  const failures: any[] = [];
  let updated = 0;
  const { outcomes, summary } = await verifyEvidenceRows(rows, {
    concurrency: CONCURRENCY,
    batchUrls: BATCH,
    onBatch: (batch: VerificationOutcome[]) => {
      updated += saveEvidenceVerification(batch);
    },
    archive: archiveInspection,
  });
  for (const outcome of outcomes) {
    if (outcome.status !== "quote_verified") {
      failures.push({ id: outcome.id, status: outcome.status, note: outcome.note });
    }
  }
  const judged = summary.quote_verified + summary.quote_not_found;
  const report = {
    ok: true,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    event: EVENT || null,
    limit: ALL ? "all" : LIMIT,
    statuses,
    concurrency: CONCURRENCY,
    ...summary,
    updated,
    matchRate: judged > 0 ? Number((summary.quote_verified / judged).toFixed(4)) : null,
    failures: failures.slice(0, 200),
    verifiedStatuses: VERIFIED_STATUSES,
  };
  if (OUT) fs.writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

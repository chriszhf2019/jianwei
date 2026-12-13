import { getProcessingQueue, retryArticleExtraction } from "../src/server/processingPipeline";

/**
 * 存量正文补全（3.0.2 七级状态里「已采集 → 已提取正文」这一跳）。
 *
 * 调度器每轮只会补 BODY_FETCH_PER_PASS 篇（默认 8，45 秒预算），
 * 存量积压（生产实测 2026-12-12：1249 篇里 contentBasis=full_article 的有 0 篇）
 * 靠每轮 8 篇要一个多月才能消化，所以这里给一个可以一次跑完、随时中断续跑的入口。
 *
 * 每篇都走与调度器、管理端按钮完全相同的 retryArticleExtraction：
 * 同一套抓取、同一份失败冷却台账（24 小时内失败过的不再重试）、同一个入库闸门
 * （抓到正文就当场把引文与页面逐字对齐并留快照）。所以本脚本重复运行是安全的。
 *
 * 用法：
 *   npx tsx scripts/backfill-bodies.ts --dry
 *   npx tsx scripts/backfill-bodies.ts --max=200 --delay=400 --deadline=900
 *   npx tsx scripts/backfill-bodies.ts --all --delay=500
 */

function argNumber(name: string, fallback: number): number {
  const hit = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  const value = Number(hit ? hit.slice(`--${name}=`.length) : NaN);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

const DRY = process.argv.includes("--dry");
const ALL = process.argv.includes("--all");
const MAX = argNumber("max", 120);
const DELAY_MS = argNumber("delay", 400);
// 墙钟上限（秒）：默认 20 分钟，避免无人值守时把小机器一直占着。
const DEADLINE_S = argNumber("deadline", 1200);
const BATCH = 6;

async function main(): Promise<void> {
  const started = Date.now();
  const deadlineMs = DEADLINE_S * 1000;
  const tally = { ok: 0, too_short: 0, fetch_failed: 0, no_source_url: 0, not_found: 0, other: 0 };
  let gateAligned = 0;
  let attempted = 0;
  let rounds = 0;

  const queue0 = getProcessingQueue(1);
  console.log(
    `[bodies] 待补正文 ${queue0.totalPending} 篇（队列注：${queue0.note}）` +
      (queue0.coolingDown ? ` 另有 ${queue0.coolingDown} 篇在 24 小时冷却中。` : "")
  );
  if (DRY) return;

  const budget = ALL ? Number.MAX_SAFE_INTEGER : MAX;
  while (attempted < budget) {
    if (Date.now() - started > deadlineMs) {
      console.log(`[bodies] 到 ${DEADLINE_S} 秒墙钟上限，停止；下次继续运行本脚本即可（失败的已进入冷却台账）。`);
      break;
    }
    const queue = getProcessingQueue(BATCH);
    if (queue.items.length === 0) {
      console.log("[bodies] 队列已空。");
      break;
    }
    rounds += 1;
    for (const item of queue.items) {
      if (attempted >= budget) break;
      attempted += 1;
      const result = await retryArticleExtraction(item.id);
      const reason = result.ok ? "ok" : result.reason || "other";
      if (reason in tally) (tally as any)[reason] += 1;
      else tally.other += 1;
      gateAligned += result.gate?.aligned || 0;
      console.log(
        `[${attempted}] ${result.ok ? "正文" : String(reason).toUpperCase()} ${String(item.title || item.id).slice(0, 42)}` +
          (result.chars ? ` ${result.chars}字` : "") +
          (result.gate?.aligned ? ` · 引文逐字命中 ${result.gate.aligned} 条` : "") +
          (result.message && !result.ok ? ` · ${result.message.slice(0, 60)}` : "")
      );
      await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    }
  }

  const summary = {
    attempted,
    rounds,
    durationMs: Date.now() - started,
    ...tally,
    gateAlignedQuotes: gateAligned,
    remaining: getProcessingQueue(1).totalPending,
  };
  console.log("[bodies] 汇总", JSON.stringify(summary));
}

main().catch((error) => {
  console.error("[bodies] 失败：", error);
  process.exitCode = 1;
});

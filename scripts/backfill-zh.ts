/**
 * 批量补齐英文新闻的中文注释（标题/摘要翻译）。
 *
 * 用法：
 *   ZH_ANNOTATION_BATCH_LIMIT=50 MAX_ROUNDS=20 npx tsx scripts/backfill-zh.ts
 *
 * 每轮最多翻译 BATCH_LIMIT 篇（默认 50），循环直到没有可翻译的英文文章。
 * 与 /api/enrich 无关，直接调用 translate 模块，复用同一份语料与持久化。
 */
import "dotenv/config";

process.env.ZH_ANNOTATION_BATCH_LIMIT = process.env.ZH_ANNOTATION_BATCH_LIMIT || "50";
const MAX_ROUNDS = Math.max(1, Number(process.env.MAX_ROUNDS || 20));

const { annotateEnglishNews } = await import("../src/server/translate");

let total = 0;
for (let round = 1; round <= MAX_ROUNDS; round += 1) {
  const { translated, skipped } = await annotateEnglishNews();
  total += translated;
  console.log(`[zh] 第 ${round} 轮 translated=${translated} skipped=${skipped} 累计=${total}`);
  if (translated === 0) break;
}
console.log(`[zh] 完成：累计翻译 ${total} 篇`);

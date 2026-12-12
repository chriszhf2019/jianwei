import { serverCorpus } from "../src/server/corpus";
import { persistCorpusEvents } from "../src/server/database/events";
import { readCorpusQuality } from "../src/server/database/corpusQuality";

/**
 * 离线重建事件簇 —— 与 POST /api/admin/events/rebuild 走同一条代码路径
 * （persistCorpusEvents(serverCorpus)），但不启服务、不触发开机摄取。
 *
 * 用途：批量清理语料后让 events / claims / evidence 随语料快照一起退役。
 * 走服务端点也一样，但那要起服务，开机摄取会消耗大模型配额并改动语料，
 * 清理后的复核应当是确定性的、只重算派生层。
 *
 * 用法：npx tsx scripts/rebuild-events.ts
 */

const before = readCorpusQuality();
console.log(
  `[rebuild] 语料可见视图 ${serverCorpus.length} 篇 · 库内归档 ${before.articles} 篇 · 事件 ${before.events} · 主张 ${before.claims} · 证据 ${before.evidence}`
);

const stats = persistCorpusEvents(serverCorpus as any[], { actor: "script" });
console.log("[rebuild] persistCorpusEvents:", JSON.stringify(stats));

const after = readCorpusQuality();
console.log(
  `[rebuild] 之后：事件 ${after.events} · 主张 ${after.claims} · 证据 ${after.evidence} · ` +
    `近 ${after.windowDays} 天窗口 ${after.windowArticles} 篇 · 最大来源 ${after.topSource} ` +
    `${((after.topSourceShare || 0) * 100).toFixed(1)}%`
);

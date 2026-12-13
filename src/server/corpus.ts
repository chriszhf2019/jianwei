import path from "node:path";
import fs from "node:fs";
import { CURATED_ARTICLES } from "../data/newsData";
import { canonicalFeedUrl, matchCorpusArticleByUrl, normalizedTitleKey, type RawFeedItem } from "./feeds";
import { feedUrls, NO_PERSIST } from "./settings";
import { applyEvidenceGate } from "./evidenceGate";
import { zhFullDate, isoToday, nowHHmm } from "./date";
import { parseArticleDate } from "../utils/articleTime";
import { sourceGroupKey } from "../utils/sourceGrouping";
import { normalizeEntityMentions } from "../utils/entityGraph";
import { normalizeRegionMentions, inferDefaultRegionMentions, inferDefaultEntityMentions } from "../utils/regionSemantics";
import { sanitizeFabricatedDerivedFields } from "../utils/derivedFieldSanitizer";
import { getArticleCanonicalCategory } from "../utils/categoryClassifier";
import { detectNewsRelationTags } from "../utils/newsRelations";
import { isEnglishNews } from "../utils/languageDetect";
import { cleanDisplayText } from "../utils/textIntegrity";
import { filterArticlesForConfiguredFeeds, isArticleUrlAllowedForFeed } from "../utils/sourceSelection";
import {
  backupDatabase,
  databaseFile,
  loadArticlesFromDatabase,
  persistArticlesToDatabase,
} from "./database";
import { claimCorpusFence, readCorpusFence } from "./database/corpusFence";
import type { CorpusStaleness } from "../shared/corpusFence";
import { isDemoDataEnabled } from "./demoData";

const CORPUS_FILE = path.join(process.cwd(), "data", "corpus.json");

const BACKUP_DIR = path.join(process.cwd(), "data", "backups");
const BACKUP_KEEP = 10;
/** 仅显式 JIANWEI_ENABLE_DEMO_DATA=1 才注入历史演示语料；默认零演示。 */
export const ALLOW_DEMO_DATA = isDemoDataEnabled();
export const LEGACY_DEMO_IDS = new Set(
  (CURATED_ARTICLES as any[]).map((article) => String(article?.id || "")).filter(Boolean)
);

/**
 * 本进程已持有的语料修订号，初值来自库里的闸门；-1 保留给「未与库同步」。
 * 必须在 loadCorpus() 首次调用之前声明——模块初始化时 `serverCorpus = loadCorpus()`
 * 会走到这里，写成后置的 let 会踩暂时性死区。
 */
let corpusRevision = 0;
let corpusStaleness: CorpusStaleness | null = null;

function writerTag(): string {
  const label = String(process.env.JIANWEI_PROCESS_LABEL || "server").trim() || "server";
  return `${label}:${process.pid}`;
}

function getFreshCuratedArticles(): any[] {
  const todayZh = zhFullDate(new Date());
  const todayIso = isoToday(new Date());
  const nowTime = nowHHmm(new Date());
  return (CURATED_ARTICLES as any[]).map((art, idx) => {
    // 动态调整其中前几篇的发布时间为今日与近3日，确保「今日速览」与精选流有数据呈现
    const dateOffset = idx % 3; // 0=今天, 1=昨天, 2=前天
    const d = new Date();
    d.setDate(d.getDate() - dateOffset);
    const dateZh = zhFullDate(d);
    const dateIso = isoToday(d);
    return {
      ...art,
      date: dateZh,
      publishedAt: `${dateIso}T${nowTime}:00.000Z`,
      sourceDate: `${dateIso} ${nowTime}`,
      timeAgo: dateOffset === 0 ? '刚刚' : `${dateOffset}天前`,
      regionMentions: Array.isArray(art.regionMentions) && art.regionMentions.length > 0 ? art.regionMentions : inferDefaultRegionMentions(art),
      entityMentions: Array.isArray(art.entityMentions) && art.entityMentions.length > 0 ? art.entityMentions : inferDefaultEntityMentions(art),
    };
  });
}

function withoutLegacyDemo(items: any[]): any[] {
  if (ALLOW_DEMO_DATA) return items;
  return items.filter((article) => !LEGACY_DEMO_IDS.has(String(article?.id || "")));
}

function withLegacyAiMetadata(items: any[]): { items: any[]; changed: number } {
  let changed = 0;
  const fields = ["sevenElements", "logicTree", "spectrumLayers", "evidenceChain"];
  const next = items.map((article) => {
    if (article?.aiFieldMeta && Object.keys(article.aiFieldMeta).length > 0) return article;
    const present = fields.filter((field) =>
      Array.isArray(article?.[field]) ? article[field].length > 0 : Boolean(article?.[field])
    );
    if (present.length === 0) return article;
    changed += 1;
    const meta = {
      provider: "unknown",
      model: "legacy-unknown",
      promptVersion: "legacy-unversioned",
      method: "legacy_unknown",
      certificationStandard: "unverified",
      calibrationStatus: "uncalibrated",
    };
    return {
      ...article,
      aiFieldMeta: {
        ...(article.aiFieldMeta || {}),
        ...Object.fromEntries(present.map((field) => [field, meta])),
      },
    };
  });
  return { items: next, changed };
}

function withCanonicalEntityMentions(items: any[]): { items: any[]; changed: number } {
  let changed = 0;
  const next = items.map((article) => {
    const raw = Array.isArray(article?.entityMentions) && article.entityMentions.length > 0
      ? article.entityMentions
      : inferDefaultEntityMentions(article);
    const normalized = normalizeEntityMentions(raw, {
      title: article.title,
      summary: article.summary,
    });
    if (JSON.stringify(normalized) === JSON.stringify(article.entityMentions)) return article;
    changed += 1;
    return { ...article, entityMentions: normalized };
  });
  return { items: next, changed };
}

function withCanonicalRegionMentions(items: any[]): { items: any[]; changed: number } {
  let changed = 0;
  const next = items.map((article) => {
    const raw = Array.isArray(article?.regionMentions) && article.regionMentions.length > 0
      ? article.regionMentions
      : inferDefaultRegionMentions(article);
    const normalized = normalizeRegionMentions(raw);
    if (JSON.stringify(normalized) === JSON.stringify(article.regionMentions)) return article;
    changed += 1;
    return { ...article, regionMentions: normalized };
  });
  return { items: next, changed };
}

function dedupeCanonicalUrls(items: any[]): { items: any[]; changed: number } {
  const byUrl = new Map<string, any>();
  const passthrough: any[] = [];
  let changed = 0;
  for (const article of items) {
    const key = article?.sourceUrl ? canonicalFeedUrl(article.sourceUrl) : "";
    if (!key) {
      passthrough.push(article);
      continue;
    }
    const existing = byUrl.get(key);
    if (!existing) {
      byUrl.set(key, article);
      continue;
    }
    changed += 1;
    const existingTime = parseArticleDate(existing.publishedAt || existing.sourceDate || existing.date) ?? 0;
    const currentTime = parseArticleDate(article.publishedAt || article.sourceDate || article.date) ?? 0;
    const keep = currentTime > existingTime ? article : existing;
    const duplicate = keep === article ? existing : article;
    const occurrences = [...(keep.sourceOccurrences || []), ...(duplicate.sourceOccurrences || [])];
    const unique = new Map(
      occurrences.filter(Boolean).map((item: any) => [`${item.sourceName}\0${item.sourceUrl || ""}`, item])
    );
    keep.sourceOccurrences = [...unique.values()];
    if (keep.sourceOccurrences.length > 1) {
      keep.sourceCount = new Set(
        keep.sourceOccurrences.map((item: any) => sourceGroupKey(item?.sourceName, item?.sourceUrl)).filter(Boolean)
      ).size;
    }
    byUrl.set(key, keep);
  }
  return { items: [...byUrl.values(), ...passthrough], changed };
}

/** 语料备份（自动保留最近 10 份）：reset / 大批量写回前调用，避免误删不可恢复 */
export function backupCorpus(reason = "manual"): string | null {
  if (NO_PERSIST) return null;
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const dest = path.join(BACKUP_DIR, `corpus-${stamp}-${reason}.json`);
    if (fs.existsSync(CORPUS_FILE)) {
      fs.copyFileSync(CORPUS_FILE, dest);
    }
    const dbDest = path.join(BACKUP_DIR, `corpus-${stamp}-${reason}.db`);
    backupDatabase(dbDest);
    if (!fs.existsSync(dest) && !fs.existsSync(dbDest)) return null;
    const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith("corpus-")).sort();
    const databaseBackups = files.filter((f) => f.endsWith(".db"));
    const keepBases = databaseBackups.slice(Math.max(0, databaseBackups.length - BACKUP_KEEP));
    for (const file of files) {
      const keep = keepBases.some((base) => file === base || file.startsWith(`${base}.`));
      if (!keep && (file.endsWith(".json") || file.endsWith(".db") || file.endsWith(".manifest.json"))) {
        fs.unlinkSync(path.join(BACKUP_DIR, file));
      }
    }
    return dest;
  } catch (e) {
    console.error("backupCorpus failed:", e);
    return null;
  }
}

export function backupDirectory(): string {
  return BACKUP_DIR;
}

/**
 * 落盘当前内存视图。返回 false 表示闸门拒绝——库里已有别人推进过的修订号，
 * 此时盖写会把外部修改（清理、迁移、演练）静默回滚，所以宁可不写。
 */
export function persistCorpus(): boolean {
  if (NO_PERSIST) {
    corpusRevision += 1;
    return true;
  }
  const at = new Date().toISOString();
  const claimed = claimCorpusFence(corpusRevision, {
    revision: corpusRevision + 1,
    writer: writerTag(),
    at,
    articles: serverCorpus.length,
  });
  if (!claimed.ok && claimed.current) {
    const remote = claimed.current;
    corpusStaleness = {
      localRevision: corpusRevision,
      remoteRevision: remote.revision,
      remoteWriter: remote.writer,
      remoteAt: remote.at,
      remoteArticles: remote.articles,
      detectedAt: at,
      refusedWrites: (corpusStaleness?.refusedWrites || 0) + 1,
    };
    console.error(
      `[corpus] 拒绝落盘：库内语料已被外部推进（本地修订 ${corpusRevision} · 库内 ${remote.revision}，` +
        `写入方 ${remote.writer} · ${remote.articles} 篇）。界面仍是本进程旧视图，` +
        `需重启服务或调用 POST /api/admin/corpus/reload 接管库内状态。`
    );
    return false;
  }
  corpusRevision += 1;
  corpusStaleness = null;
  try {
    persistArticlesToDatabase(serverCorpus);
    fs.mkdirSync(path.dirname(CORPUS_FILE), { recursive: true });
    const temp = `${CORPUS_FILE}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(serverCorpus), "utf-8");
    fs.renameSync(temp, CORPUS_FILE);
  } catch (e) {
    console.error("failed to persist corpus:", e);
  }
  return true;
}

function loadCorpus(): any[] {
  const freshCurated = getFreshCuratedArticles();

  if (NO_PERSIST) {
    return ALLOW_DEMO_DATA ? freshCurated : [];
  }
  const fromDatabase = loadArticlesFromDatabase();
  if (fromDatabase !== null) {
    // 与库内闸门对齐：本进程从这一刻起拥有「当前修订号」，后续落盘要靠它证明
    // 自己没有盖写外部修改。没有闸门行时从 0 开始，首写建立基线。
    const fence = readCorpusFence();
    corpusRevision = fence?.revision ?? 0;
    corpusStaleness = null;
    let cleaned = withoutLegacyDemo(fromDatabase);
    if (ALLOW_DEMO_DATA) {
      const dbMap = new Map<string, any>(cleaned.map((art) => [String(art?.id || ""), art]));
      for (const cur of freshCurated) {
        const curId = String(cur.id || "");
        if (dbMap.has(curId)) {
          const existing = dbMap.get(curId)!;
          dbMap.set(curId, {
            ...cur,
            ...existing,
            sourceUrl: existing.sourceUrl || cur.sourceUrl,
            sourceName: existing.sourceName || cur.sourceName,
            sourceDate: existing.sourceDate || cur.sourceDate,
          });
        } else {
          dbMap.set(curId, cur);
        }
      }
      cleaned = Array.from(dbMap.values());
    }
    if (cleaned.length === 0 && ALLOW_DEMO_DATA) {
      persistArticlesToDatabase(freshCurated);
      return freshCurated;
    }
    const deduped = dedupeCanonicalUrls(cleaned);
    const regions = withCanonicalRegionMentions(deduped.items);
    const entities = withCanonicalEntityMentions(regions.items);
    const categorized = withCanonicalCategory(entities.items);
    const related = withCanonicalRelationTags(categorized);
    const migrated = withLegacyAiMetadata(related.items);
    const sanitized = sanitizeFabricatedDerivedFields(migrated.items as any[]);
    if (!NO_PERSIST) {
      persistArticlesToDatabase(sanitized.items);
      fs.writeFileSync(CORPUS_FILE, JSON.stringify(sanitized.items), "utf-8");
    }
    return filterArticlesForConfiguredFeeds(sanitized.items, feedUrls());
  }
  try {
    if (fs.existsSync(CORPUS_FILE)) {
      const arr = JSON.parse(fs.readFileSync(CORPUS_FILE, "utf-8"));
      if (Array.isArray(arr) && arr.length > 0) {
        const cleaned = withoutLegacyDemo(arr);
        const deduped = dedupeCanonicalUrls(cleaned);
        const regions = withCanonicalRegionMentions(deduped.items);
        const entities = withCanonicalEntityMentions(regions.items);
        const categorized = withCanonicalCategory(entities.items);
        const related = withCanonicalRelationTags(categorized);
        const migrated = withLegacyAiMetadata(related.items);
        const sanitized = sanitizeFabricatedDerivedFields(migrated.items as any[]);
        if (
          !NO_PERSIST &&
          (cleaned.length !== arr.length || deduped.changed > 0 || sanitized.changed > 0)
        ) {
          backupCorpus("remove-legacy-demo");
        }
        persistArticlesToDatabase(sanitized.items);
        fs.writeFileSync(CORPUS_FILE, JSON.stringify(sanitized.items), "utf-8");
        return filterArticlesForConfiguredFeeds(sanitized.items, feedUrls());
      }
    }
  } catch (e) {
    console.error("corpus file unreadable, returning empty corpus:", e);
  }

  if (ALLOW_DEMO_DATA) {
    persistArticlesToDatabase(freshCurated);
    return freshCurated;
  }
  return [];
}

function withCanonicalCategory(items: any[]): any[] {
  return items.map((article) => {
    const canonical = getArticleCanonicalCategory(article);
    return article.category === canonical ? article : { ...article, category: canonical };
  });
}

function withCanonicalRelationTags(items: any[]): { items: any[]; changed: number } {
  let changed = 0;
  const next = items.map((article) => {
    const relationTags = detectNewsRelationTags(article);
    if (JSON.stringify(relationTags) === JSON.stringify(article.relationTags || [])) return article;
    changed += 1;
    return { ...article, relationTags };
  });
  return { items: next, changed };
}

export let serverCorpus: any[] = loadCorpus();
export let lastIngest: any = null;

export function getCorpusRevision(): number {
  return corpusRevision;
}

/** 非 null 表示本进程的视图已落后于库，且落盘正在被闸门拒绝。 */
export function getCorpusStaleness(): CorpusStaleness | null {
  return corpusStaleness;
}

/** Rebuild the in-memory corpus after source/sector settings change. */
export function reloadCorpusFromSettings(): number {
  // 重新加载会顺带把修订号与库内闸门对齐，因此这里不再自增：
  // 自增会让本进程误以为自己拥有下一个修订号，从而绕过闸门。
  serverCorpus = loadCorpus();
  return serverCorpus.length;
}

export function toFeedArticle(raw: RawFeedItem, index: number): any {
  let sourceName = "外部信源";
  try {
    sourceName = new URL(raw.link).hostname.replace(/^www\./, "");
  } catch {
    /* 保持默认 */
  }
  const summary = cleanDisplayText(raw.description || raw.title, 600);
  const inferredCategory = getArticleCanonicalCategory({
    title: raw.title,
    summary,
    sourceUrl: raw.link,
    sourceName,
  });
  const relationTags = detectNewsRelationTags({
    title: raw.title,
    summary,
    category: inferredCategory,
  });
  // 英文原文新闻：确定性判定并标记，等待翻译任务补中文注释（无需在摄取时阻塞）。
  const english = isEnglishNews(raw.title, summary);
  return {
    id: `feed-${Date.now()}-${index}`,
    title: raw.title,
    subtitle: "",
    oneSentenceVerdict: "",
    category: inferredCategory || "外部信源",
    tags: [],
    relationTags,
    date: zhFullDate(new Date()),
    timeAgo: "刚刚",
    readTimeMinutes: 3,
    summary,
    coreQuote: "",
    quoteAuthor: "",
    sourceName,
    sourceDate: `${isoToday(new Date())} ${nowHHmm(new Date())}`,
    sourceCount: 1,
    impactScope: "特定行业",
    sourceUrl: raw.link,
    sourceOccurrences: [{
      sourceName,
      sourceUrl: raw.link,
      publishedAt: raw.pubDate || null,
      title: raw.title,
    }],
    isExternal: true,
    publishedAt: raw.pubDate || null,
    ...(english
      ? {
          isEnglish: true,
          zhAnnotation: { status: "untranslated", note: "英文原文，待翻译" },
        }
      : {}),
    // 不伪造 AI 字段：未生成就留空，由前端明确展示「待生成」并提供生成入口。
    // 旧实现把 simpleSay 填成原始 RSS 摘要、coreEntity 填成来源域名、keyAction 填成标题，
    // 导致「大白话」显示通稿原文、「脱水」把 ithome.com 当核心主体、
    // 标准流又把标题当成「AI 解读（动机）」展示。
    tongsuSummary: { simpleSay: "", whyExplanation: "", whatItMeans: "", jargonTerms: [] },
    dehydratedItems: {
      coreEntity: "",
      keyAction: "",
      relatedCount: 0,
      coreShifts: [],
      impactHighlights: [],
    },
    spectrumLayers: [],
  };
}

export function appendFeedItems(
  items: RawFeedItem[],
  maxAgeDays: number,
  meta: {
    urls?: string[];
    errors?: string[];
    dedupedSkipped?: number;
    /** 因单源配额被丢弃、未进语料的条数 */
    capped?: number;
    /** 本轮生效的每源每轮配额（0 = 不限） */
    capPerSource?: number;
    sourceResults?: Array<{
      url: string;
      ok: boolean;
      attempts: number;
      itemCount: number;
      durationMs: number;
      error?: string;
    }>;
  } = {}
): { added: number; skipped: number; skippedStale: number; mergedSources: number; corpusSize: number } {
  const existingByTitle = new Map<string, any>();
  const existingByUrl = new Map<string, any>();
  for (const article of serverCorpus) {
    const titleKey = normalizedTitleKey(article.title);
    if (titleKey) existingByTitle.set(titleKey, article);
    if (article.sourceUrl) existingByUrl.set(canonicalFeedUrl(article.sourceUrl), article);
  }
  let localAdded = 0;
  let skipped = 0;
  let skippedStale = 0;
  let mergedSources = 0;
  for (const raw of items) {
    if (raw.feedUrl && !isArticleUrlAllowedForFeed(raw.feedUrl, raw.link)) {
      skipped += 1;
      continue;
    }
    let ageDays: number | null = null;
    if (raw.pubDate) {
      const ts = parseArticleDate(raw.pubDate);
      if (ts !== null) ageDays = (Date.now() - ts) / (24 * 3600 * 1000);
    }
    if (ageDays !== null && ageDays > maxAgeDays) {
      skippedStale += 1;
      continue;
    }
    const titleKey = normalizedTitleKey(raw.title);
    const urlKey = canonicalFeedUrl(raw.link);
    if (!titleKey || !urlKey || existingByUrl.has(urlKey)) {
      skipped += 1;
      continue;
    }
    const existingArticle = existingByTitle.get(titleKey);
    if (existingArticle) {
      const occurrences = Array.isArray(existingArticle.sourceOccurrences)
        ? existingArticle.sourceOccurrences
        : [{
            sourceName: existingArticle.sourceName || "外部信源",
            sourceUrl: existingArticle.sourceUrl || "",
            publishedAt: existingArticle.publishedAt || null,
            title: existingArticle.title,
          }];
      let sourceName = "外部信源";
      try {
        sourceName = new URL(raw.link).hostname.replace(/^www\./, "");
      } catch {
        /* 保持默认 */
      }
      const knownPublisher = [
        existingArticle.sourceName,
        ...occurrences.map((item: any) => item?.sourceName),
      ].includes(sourceName);
      if (knownPublisher) {
        skipped += 1;
        continue;
      }
      occurrences.push({
        sourceName,
        sourceUrl: raw.link,
        publishedAt: raw.pubDate || null,
        title: raw.title,
      });
      existingArticle.sourceOccurrences = occurrences;
      existingArticle.sourceCount = new Set(
        occurrences
          .map((item: any) => sourceGroupKey(item?.sourceName, item?.sourceUrl))
          .filter(Boolean)
      ).size;
      existingByUrl.set(urlKey, existingArticle);
      mergedSources += 1;
      continue;
    }
    const created = toFeedArticle(raw, localAdded);
    serverCorpus.push(created);
    existingByTitle.set(titleKey, created);
    existingByUrl.set(urlKey, created);
    localAdded += 1;
  }
  const result = { added: localAdded, skipped, skippedStale, mergedSources, corpusSize: serverCorpus.length };
  // 记录抓取元信息（含失败源 errors）：不可达源必须可见，不能静默丢弃
  lastIngest = {
    at: new Date().toISOString(),
    urls: meta.urls || [],
    ...result,
    dedupedByTitle: meta.dedupedSkipped ?? 0,
    // 配额丢弃量必须可见：否则「为什么这个源只进了 10 条」只能靠猜
    capped: meta.capped ?? 0,
    capPerSource: meta.capPerSource ?? 0,
    mergedSources,
    maxAgeDays,
    errors: meta.errors || [],
    sourceResults: meta.sourceResults || [],
  };
  persistCorpus();
  return result;
}

export function resetCorpus(): void {
  serverCorpus = ALLOW_DEMO_DATA ? (CURATED_ARTICLES as any[]).map((a) => ({ ...a })) : [];
  lastIngest = null;
  persistCorpus();
}

export function pruneExternalCorpus(maxAgeDays = 30): number {
  if (NO_PERSIST) return 0;
  const now = Date.now();
  const maxAgeMs = maxAgeDays * 24 * 3600 * 1000;
  const before = serverCorpus.length;
  serverCorpus = serverCorpus.filter((a) => {
    if (!a?.isExternal) return true;
    if (!a?.publishedAt) return true;
    const ts = parseArticleDate(String(a.publishedAt));
    return ts === null || now - ts <= maxAgeMs;
  });
  const removed = before - serverCorpus.length;
  if (removed > 0) persistCorpus();
  return removed;
}

export function corpusSortTime(a: any): number {
  if (a?.publishedAt) {
    const ts = parseArticleDate(String(a.publishedAt));
    if (ts !== null) return ts;
  }
  if (a?.sourceDate) {
    const ts = parseArticleDate(String(a.sourceDate));
    if (ts !== null) return ts;
  }
  if (a?.date) {
    const ts = parseArticleDate(String(a.date));
    if (ts !== null) return ts;
  }
  return 0;
}

export function findCorpusArticle(articleId: string): any | undefined {
  return serverCorpus.find((a) => String(a?.id) === String(articleId));
}

/** 抓取全文回填的上限（字符数），与 fetch-article 的正文上限保持一致。 */
const CONTENT_BACKFILL_CAP = Number(process.env.FETCH_ARTICLE_CONTENT_CAP || 40_000);

/**
 * 把抓取的全文回填进匹配文章的 content 字段。
 * 只在新正文更长时覆盖（避免用更短的摘要覆盖已有全文）；命中则持久化。
 */
export function backfillArticleContent(input: {
  requestedUrl: string;
  finalUrl?: string;
  content: string;
}): { matched: boolean; articleId?: string } {
  const text = String(input.content || "").trim();
  if (text.length < 40) return { matched: false };

  const article = matchCorpusArticleByUrl(serverCorpus, input.requestedUrl, input.finalUrl);
  if (!article) return { matched: false };

  const existing = String(article.content || "").trim();
  if (existing.length >= text.length) return { matched: true, articleId: article.id };

  article.content = text.slice(0, CONTENT_BACKFILL_CAP);
  // 第三个正文写入点（核验中继与 /api/source/* 回灌）。同一条闸门，
  // 这里没有完整的抓取结果对象，就用已经拿到的页面文本构造一个：
  // 命中即留证升档，未命中不改状态（verificationFor 会因缺段落文本判为 blocked，
  // 而闸门只对 quote_verified 动手，所以不会误写）。
  try {
    applyEvidenceGate(
      article,
      {
        status: "reachable_unverified",
        requestedUrl: input.requestedUrl,
        finalUrl: input.finalUrl,
        pageText: text,
        fetchedAt: new Date().toISOString(),
      },
      { checkedBy: "content_backfill" }
    );
  } catch (error) {
    console.error("[gate] 正文回灌后的引文对齐失败：", error);
  }
  persistCorpus();
  return { matched: true, articleId: article.id };
}

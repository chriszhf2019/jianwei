import { openDatabase } from './connection';
import { quoteFingerprint } from '../../shared/quoteMatch';

/** 凭证表的形状指纹：行数 + 最新时间，变了才重新解析 payload。 */
function snapshotSignature(db: any): string {
  const row = db
    .prepare('SELECT COUNT(*) AS n, COALESCE(MAX(checked_at), \'\') AS at FROM source_checks')
    .get() as { n: number | bigint; at: string };
  return `${Number(row.n) || 0}|${row.at}`;
}

let cache: { signature: string; fingerprints: string[] } | null = null;

/**
 * 已逐字核验的引文索引（内容级，不按事件 id）。
 *
 * 为什么不用 evidence.id：事件每天重新聚类，id 是 event|claim|article 的稳定哈希，
 * 聚类一变 id 就变（生产实测：51,425 行时间线 / 27,962 次事件编辑对 547 个活跃事件）。
 * 网页端与小程序端是按语料**现算**事件树的，所以核验结论必须按「原文 URL + 引文内容」
 * 来匹配，才能在重新聚类后仍然接得上——这就是把 fingerprint 放共享层的原因。
 *
 * 两个来源，取并集：
 * 1. `evidence.verification='quote_verified'` —— 在线核验跑完后回写的档位；
 * 2. `source_checks` 里已经留了正文凭证的行 —— 入库闸门当场对齐的结论。
 *    只有第 1 个来源时，新文章要等下一次调度（6 小时）核验回写才升档；
 *    第 2 个来源让「抓取正文的那一刻」就直接生效，这正是闸门存在的意义。
 */
export function listVerifiedQuoteFingerprints(): string[] {
  const db = openDatabase();
  try {
    const rows = db
      .prepare(
        `SELECT DISTINCT source_url, quote
         FROM evidence
         WHERE active = 1
           AND verification = 'quote_verified'
           AND source_url LIKE 'http%'
           AND quote IS NOT NULL
           AND length(trim(quote)) > 0`
      )
      .all() as Array<{ source_url: string; quote: string }>;
    const fingerprints = new Set(rows.map((row) => quoteFingerprint(row.source_url, row.quote)));
    const signature = snapshotSignature(db);
    if (cache && cache.signature === signature) {
      for (const fp of cache.fingerprints) fingerprints.add(fp);
      return [...fingerprints];
    }
    const checks = db
      .prepare(
        `SELECT source_url, payload FROM source_checks
         WHERE status IN ('quote_verified','verified_quote')
           AND page_text IS NOT NULL
           AND source_url LIKE 'http%'
           AND payload LIKE '%"quote"%'`
      )
      .all() as Array<{ source_url: string; payload: string }>;
    const fromChecks: string[] = [];
    for (const row of checks) {
      try {
        const quote = String(JSON.parse(row.payload)?.quote || "");
        if (quote.trim()) fromChecks.push(quoteFingerprint(row.source_url, quote));
      } catch {
        // payload 不是 JSON（历史遗留）就跳过，不影响另一条来源
      }
    }
    cache = { signature, fingerprints: fromChecks };
    for (const fp of fromChecks) fingerprints.add(fp);
    return [...fingerprints];
  } finally {
    db.close();
  }
}

/**
 * 按文章给出「这句是在来源页逐字命中过的」原句清单（最多 2 条，每条截到 240 字）。
 *
 * 为什么列表接口要带这个字段：为省流量，`/api/corpus` 把正文截到 1200 字，
 * 而界面是拿正文里的逐字句子去撞指纹的（`extractVerbatimQuote` → `isQuoteVerified`）。
 * 被截掉的那部分正文里的句子就撞不到了——本地实测（2026-12-13）C 档 524 → 386，
 * 也就是瘦身会把刚接上的证据环又弄断。核验结论本身是存下来的（evidence.verification），
 * 所以正确做法是把**已被证明的那几句**随列表下发，而不是把整篇正文再塞回去。
 */
const QUOTES_PER_ARTICLE = 2;
const QUOTE_MAX_CHARS = 240;

let quoteCache: { signature: string; byArticle: Map<string, string[]> } | null = null;

/** 结论表形状指纹：条数 + 最新回写时间，变了才重建映射。 */
function evidenceSignature(db: any): string {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(MAX(updated_at), '') AS at
       FROM evidence WHERE verification = 'quote_verified'`
    )
    .get() as { n: number | bigint; at: string };
  return `${Number(row.n) || 0}|${row.at}`;
}

export function mapVerifiedQuotesByArticle(): Map<string, string[]> {
  const db = openDatabase();
  try {
    const signature = evidenceSignature(db);
    if (quoteCache && quoteCache.signature === signature) return quoteCache.byArticle;
    const rows = db
      .prepare(
        `SELECT article_id, quote, updated_at FROM evidence
         WHERE active = 1
           AND verification = 'quote_verified'
           AND article_id IS NOT NULL
           AND quote IS NOT NULL
           AND length(trim(quote)) > 0
         ORDER BY article_id, updated_at DESC`
      )
      .all() as Array<{ article_id: string; quote: string; updated_at: string }>;
    const byArticle = new Map<string, string[]>();
    for (const row of rows) {
      const list = byArticle.get(row.article_id) || [];
      if (list.length >= QUOTES_PER_ARTICLE) continue;
      const text = String(row.quote || "").trim().slice(0, QUOTE_MAX_CHARS);
      if (text.length >= 12 && !list.includes(text)) list.push(text);
      if (list.length) byArticle.set(row.article_id, list);
    }
    quoteCache = { signature, byArticle };
    return byArticle;
  } finally {
    db.close();
  }
}

/** 核验进度概览，供管理端与"证据环是否真的在转"自检。 */
export function verificationFunnel(): {
  activeEvidence: number;
  withQuote: number;
  quoteVerified: number;
  quoteNotFound: number;
  paraphrase: number;
  blocked: number;
  snapshots: number;
  /** 其中由入库闸门当场对齐的凭证条数（checkedBy=ingest） */
  ingestAligned: number;
} {
  const db = openDatabase();
  try {
    const one = (sql: string) => Number((db.prepare(sql).get() as { n: number | bigint }).n) || 0;
    return {
      activeEvidence: one('SELECT COUNT(*) n FROM evidence WHERE active = 1'),
      withQuote: one("SELECT COUNT(*) n FROM evidence WHERE active = 1 AND quote IS NOT NULL AND length(trim(quote)) > 0"),
      quoteVerified: one("SELECT COUNT(*) n FROM evidence WHERE active = 1 AND verification = 'quote_verified'"),
      quoteNotFound: one("SELECT COUNT(*) n FROM evidence WHERE active = 1 AND verification = 'quote_not_found'"),
      paraphrase: one("SELECT COUNT(*) n FROM evidence WHERE active = 1 AND verification = 'paraphrase'"),
      blocked: one("SELECT COUNT(*) n FROM evidence WHERE active = 1 AND verification = 'blocked'"),
      snapshots: one('SELECT COUNT(*) n FROM source_checks WHERE page_text IS NOT NULL'),
      ingestAligned: one(
        `SELECT COUNT(*) n FROM source_checks
         WHERE status IN ('quote_verified','verified_quote') AND payload LIKE '%"checkedBy":"ingest"%'`
      ),
    };
  } finally {
    db.close();
  }
}

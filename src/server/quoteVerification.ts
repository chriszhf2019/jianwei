import {
  evaluateQuoteMatch,
  findQuoteContext,
  inspectSource,
  sourceCheckKey,
  type SourceInspectionResult,
} from "./sourceVerification";
import { loadSourceCheck, loadSourcePageText } from "./database/sourceChecks";

/**
 * 逐字引文核验（3.0 验收 5.2.2 / A-EVD）· 共享规则。
 *
 * 脚本（scripts/verify-quotes.ts）与定时采集（scheduler）都用这一套判定：
 * - quote_verified：来源页面正文/段落/标题元描述中能找到逐字引句；
 * - quote_not_found：正文已读取，但找不到该引句；
 * - quote_too_short：引句过短，无法判定；
 * - blocked：页面不可达/超时/被拦截或正文提取不完整，保留 linked，不冒充已核验。
 *
 * 只产出核验结论，不改写 quote、主张或 verdict。
 */

export type EvidenceVerificationStatus =
  | "quote_verified"
  | "quote_not_found"
  | "quote_too_short"
  | "blocked";

export const VERIFIED_STATUSES: EvidenceVerificationStatus[] = [
  "quote_verified",
  "quote_not_found",
  "quote_too_short",
  "blocked",
];

export interface VerificationRow {
  id: string;
  event_id: string;
  source_url: string;
  quote: string;
  article_id: string | null;
  /** 抓取前的核验状态。用于区分"声称逐字却被证伪"与"本来就标为转述"。 */
  prior_status?: string | null;
}

export interface VerificationOutcome {
  id: string;
  status: EvidenceVerificationStatus;
  /** 真正写库的状态：转述句在来源页找不到时退回 paraphrase，不冒充 quote_not_found */
  storedStatus: EvidenceVerificationStatus | 'paraphrase';
  offset: number | null;
  note: string;
  contentHash: string | null;
}

export interface InspectionArchiveEntry {
  url: string;
  quote: string;
  result: SourceInspectionResult;
  outcome: VerificationOutcome;
}

export function verificationFor(
  result: SourceInspectionResult,
  quote: string
): { status: EvidenceVerificationStatus; offset: number | null; note: string } {
  if (!result.pageText) {
    return {
      status: "blocked",
      offset: null,
      note: `来源页面未读取成功（${result.status}${result.reason ? `：${result.reason}` : ""}），未做引文判定。`,
    };
  }
  const head = result.pageText.slice(0, 1200).toLowerCase();
  const challenge =
    /client challenge|just a moment|enable javascript|access denied|attention required|captcha|cloudflare|验证码|人机验证|安全验证/.test(
      head
    );
  // 反爬挑战页、纯前端壳页的正文往往只有导航或一句提示；这时不能把"没找到引句"
  // 当成错引。先尝试原始 HTML 文本；两者都不可靠时才记 blocked。
  const weakExtraction =
    result.pageText.length < 800 ||
    (challenge && result.pageText.length < 3000) ||
    (result.paragraphText ? result.paragraphText.length < 400 : true);
  // 引句可能来自正文、原始 HTML 文本、标题或元描述（feed/SEO 摘要）。
  // 逐层比对，命中哪一层就如实注明；只有全部找不到才记 quote_not_found。
  const metadataText = [result.title, result.description].filter(Boolean).join("\n");
  const layers = [
    { key: "body", label: "正文", text: result.pageText },
    { key: "paragraph", label: "页面段落", text: result.paragraphText },
    { key: "meta", label: "标题或元描述", text: metadataText },
  ];
  let tooShort = false;
  for (const layer of layers) {
    if (!layer.text) continue;
    const match = evaluateQuoteMatch(layer.text, quote);
    if (match.status === "quote_too_short") tooShort = true;
    if (match.status === "verified_quote") {
      const context = layer.key === "body" ? findQuoteContext(layer.text, quote) : null;
      return {
        status: "quote_verified",
        offset: context ? context.offset : null,
        note:
          layer.key === "body"
            ? `已在来源页面正文中逐字匹配${result.httpStatus ? `（HTTP ${result.httpStatus}）` : ""}。`
            : layer.key === "paragraph"
              ? "已在页面段落中逐字匹配（正文提取未覆盖该段）。"
              : "已在来源页面的标题或元描述中逐字匹配（非正文段落）。",
      };
    }
  }
  if (tooShort) {
    return { status: "quote_too_short", offset: null, note: "引句过短，未做逐字判定。" };
  }
  if (weakExtraction) {
    return {
      status: "blocked",
      offset: null,
      note: `来源页面正文提取不完整（正文 ${result.pageText.length} 字 / 段落 ${result.paragraphText?.length || 0} 字），无法可靠判定引文。`,
    };
  }
  return {
    status: "quote_not_found",
    offset: null,
    note: "来源页面正文已读取，但没有找到这条引句的逐字原文。",
  };
}

export interface VerifyRowsSummary {
  requested: number;
  urls: number;
  quote_verified: number;
  quote_not_found: number;
  quote_too_short: number;
  blocked: number;
}

/**
 * 写库状态：逐字命中一律升级；**没命中时区分两种前态**。
 *
 * 库里 549 条证据的引句全是入库摘要/标题的转述（verification=paraphrase），
 * 它们本来就没声称"原文有此句"。若把"来源页找不到"记成 quote_not_found，
 * 等于把一条诚实的转述改写成一条被证伪的引文——而 quote_not_found 在产品里
 * 是有罪标记（管理端按它扣质量分）。所以转述未命中就退回转述，只补一句说明。
 */
export function storedStatusFor(
  verdict: EvidenceVerificationStatus,
  priorStatus?: string | null
): VerificationOutcome['storedStatus'] {
  if (verdict === 'quote_not_found' && String(priorStatus || '') === 'paraphrase') return 'paraphrase';
  return verdict;
}

/**
 * 已归档快照的复用窗口。默认 7 天：比语料保留窗口短，
 * 让改版后的页面有机会被重新抓一次，而不是长期靠旧快照判命中。
 */
export const SNAPSHOT_REUSE_TTL_MS = Number(
  process.env.QUOTE_SNAPSHOT_REUSE_TTL_MS || 7 * 24 * 60 * 60 * 1000
);

/** 快照里存的状态可能来自两种口径（evidence 词表 / inspection 词表），都算已判定。 */
const ARCHIVED_VERIFIED = ["quote_verified", "verified_quote"];

/**
 * 这一组引文能不能全部靠已保存的正文快照判定？
 * 能就返回快照文本（最长的哪份），不能就返回 null 让调用方联网重取。
 * 逐条都用 evaluateQuoteMatch 实比对，而不是只信缓存里的状态字段——
 * 缓存可能是旧版留下的、也可能引句后来被改写过。
 */
export function reusableSnapshot(url: string, quotes: string[]): string | null {
  let best = "";
  for (const quote of quotes) {
    if (!String(quote || "").trim()) return null;
    const key = sourceCheckKey(url, quote);
    const cached = loadSourceCheck(key, SNAPSHOT_REUSE_TTL_MS);
    if (!cached || !ARCHIVED_VERIFIED.includes(String(cached.status || ""))) return null;
    const snapshot =
      loadSourcePageText(key) || loadSourcePageText(sourceCheckKey(url, "")) || "";
    if (!snapshot) return null;
    if (evaluateQuoteMatch(snapshot, quote).status !== "verified_quote") return null;
    if (snapshot.length > best.length) best = snapshot;
  }
  return best || null;
}

/**
 * 按 URL 分组抓取（同一 URL 只抓一次，用最长引句探测），再对组内每条证据判定。
 * onBatch 每处理完一批 URL 回调一次，供调用方分批落库、断点续跑。
 * archive 每判定一条回调一次，供调用方把页面快照与结论留成内容级凭证（source_checks）。
 */
export async function verifyEvidenceRows(
  rows: VerificationRow[],
  options: {
    concurrency?: number;
    batchUrls?: number;
    onBatch?: (outcomes: VerificationOutcome[]) => void | Promise<void>;
    archive?: (entry: InspectionArchiveEntry) => void | Promise<void>;
  } = {}
): Promise<{ outcomes: VerificationOutcome[]; summary: VerifyRowsSummary; failures: any[] }> {
  const concurrency = Math.max(1, Math.min(12, options.concurrency || 4));
  const batchUrls = Math.max(1, options.batchUrls || 100);
  const byUrl = new Map<string, VerificationRow[]>();
  for (const row of rows) {
    const url = String(row.source_url || "");
    if (!byUrl.has(url)) byUrl.set(url, []);
    byUrl.get(url)!.push(row);
  }
  const summary: VerifyRowsSummary = {
    requested: rows.length,
    urls: byUrl.size,
    quote_verified: 0,
    quote_not_found: 0,
    quote_too_short: 0,
    blocked: 0,
  };
  const outcomes: VerificationOutcome[] = [];
  const failures: any[] = [];
  let pendingBatch: VerificationOutcome[] = [];

  async function flush(force = false): Promise<void> {
    if (!options.onBatch) return;
    if (pendingBatch.length === 0) return;
    if (!force && pendingBatch.length < batchUrls) return;
    const batch = pendingBatch;
    pendingBatch = [];
    await options.onBatch(batch);
  }

  const entries = [...byUrl.entries()];
  let cursor = 0;
  let sinceFlush = 0;

  async function worker(): Promise<void> {
    while (cursor < entries.length) {
      const index = cursor;
      cursor += 1;
      const [url, group] = entries[index];
      const probe = [...group].sort((a, b) => b.quote.length - a.quote.length)[0];
      // 已经留过正文快照、且这一组的引文全部能在快照里逐字命中的，直接复用结论：
      // 不再重复抓同一个 URL。入库闸门就是靠这条复用生效的——
      // 抓正文的那一刻已经留了凭证，几小时后的核验轮次没必要再打一次站点。
      // 只要有一条对不上就整组联网重取：拿旧快照证明"没命中"会把页面改版
      // 误判成错引，这个代价不能省。
      const snapshot = reusableSnapshot(
        url,
        group.map((row) => row.quote)
      );
      let result: SourceInspectionResult;
      if (snapshot) {
        result = {
          status: "verified_quote",
          requestedUrl: url,
          pageText: snapshot,
          paragraphText: snapshot,
          fetchedAt: new Date().toISOString(),
          cached: true,
        };
      } else {
        try {
          result = await inspectSource(url, probe.quote);
        } catch (error: any) {
          result = {
            status: "network_error",
            requestedUrl: url,
            fetchedAt: new Date().toISOString(),
            reason: String(error?.message || error),
          };
        }
      }
      for (const row of group) {
        const verdict = verificationFor(result, row.quote);
        const stored = storedStatusFor(verdict.status, row.prior_status);
        const outcome: VerificationOutcome = {
          id: row.id,
          status: verdict.status,
          storedStatus: stored,
          offset: verdict.offset,
          note:
            stored === "paraphrase"
              ? `${verdict.note}该引句本来就标为入库摘要的转述，未声称原文有此句。`
              : verdict.note,
          contentHash: result.contentHash || null,
        };
        outcomes.push(outcome);
        pendingBatch.push(outcome);
        summary[verdict.status] += 1;
        if (options.archive) {
          try {
            await options.archive({ url, quote: row.quote, result, outcome });
          } catch (error) {
            console.error("[evidence] 快照归档失败：", error);
          }
        }
        if (verdict.status !== "quote_verified") {
          failures.push({
            id: row.id,
            url,
            status: verdict.status,
            storedStatus: stored,
            pageTextLength: result.pageText ? result.pageText.length : 0,
            title: result.title || null,
            reason: verdict.status === "blocked" ? result.reason || result.status : undefined,
          });
        }
      }
      sinceFlush += 1;
      if (sinceFlush >= batchUrls) {
        sinceFlush = 0;
        await flush(true);
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(entries.length, 1)) }, () => worker())
  );
  await flush(true);
  return { outcomes, summary, failures };
}

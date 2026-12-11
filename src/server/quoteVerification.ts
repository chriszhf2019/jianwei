import {
  evaluateQuoteMatch,
  findQuoteContext,
  inspectSource,
  type SourceInspectionResult,
} from "./sourceVerification";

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
}

export interface VerificationOutcome {
  id: string;
  status: EvidenceVerificationStatus;
  offset: number | null;
  note: string;
  contentHash: string | null;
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
 * 按 URL 分组抓取（同一 URL 只抓一次，用最长引句探测），再对组内每条证据判定。
 * onBatch 每处理完一批 URL 回调一次，供调用方分批落库、断点续跑。
 */
export async function verifyEvidenceRows(
  rows: VerificationRow[],
  options: {
    concurrency?: number;
    batchUrls?: number;
    onBatch?: (outcomes: VerificationOutcome[]) => void | Promise<void>;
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
      let result: SourceInspectionResult;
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
      for (const row of group) {
        const verdict = verificationFor(result, row.quote);
        const outcome: VerificationOutcome = {
          id: row.id,
          status: verdict.status,
          offset: verdict.offset,
          note: verdict.note,
          contentHash: result.contentHash || null,
        };
        outcomes.push(outcome);
        pendingBatch.push(outcome);
        summary[verdict.status] += 1;
        if (verdict.status !== "quote_verified") {
          failures.push({
            id: row.id,
            url,
            status: verdict.status,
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

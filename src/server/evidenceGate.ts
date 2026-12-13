import {
  QUOTE_MIN_MATCH_CHARS,
  canonicalQuoteUrl,
  normalizeQuoteForMatch,
  quoteFingerprint,
} from "../shared/quoteMatch";
import { persistSourceCheck } from "./database/sourceChecks";
import { markEvidenceAligned } from "./database/evidenceVerification";
import { NO_PERSIST } from "./settings";
import { sourceCheckKey, type SourceInspectionResult } from "./sourceVerification";
import { verificationFor, type VerificationOutcome } from "./quoteVerification";

/**
 * 入库闸门：正文一到手就把引文与来源页逐字对齐。
 *
 * 为什么要有这一步（2026-12-12 实测）：证据环接通后，逐字命中的唯一来源是
 * 「定时采集之后另跑一轮在线核验」。抓取正文的那一刻，页面文本已经在内存里了，
 * 却什么也没判定——新文章一律先落 `paraphrase`，等下一次调度（6 小时）才升档，
 * 而且升档时又把同一个 URL 重新抓一遍。入库时不对齐，等于把已经拿到的证据扔掉再花钱重取。
 *
 * 闸门只做一件事：用与在线核验完全相同的判定（`verificationFor`，同一套归一化与
 * 分层比对）就地把结论落成内容级凭证（source_checks）并回写 evidence 档位。
 * 不做的事：不联网、不编造引文、不把"没命中"记成 quote_not_found
 * （转述句本来就没声称原文有此句，见 quoteVerification.storedStatusFor 的说明）。
 */

export interface GateAlignedQuote {
  /** 实际用于匹配的引文原文 */
  quote: string;
  /** 与 verifiedQuoteIndex 同口径的指纹（URL + 归一化引文） */
  fingerprint: string;
  offset: number | null;
  note: string;
  /** 这条引文在入库数据里的来处，便于回溯：摘要 / 标题 / 证据链 */
  from: "summary" | "title" | "chain";
}

export interface GateOutcome {
  url: string;
  /** 逐字命中并已留凭证的引文 */
  aligned: GateAlignedQuote[];
  /** 判定过但没命中的引文：保持原状态，等在线核验或人工处理 */
  deferred: Array<{ quote: string; status: string; note: string }>;
  /** 太短、根本不该拿去比对的引文条数（不静默丢弃，计入漏斗） */
  skippedShort: number;
}

const EMPTY: GateOutcome = { url: "", aligned: [], deferred: [], skippedShort: 0 };

/** 一篇文章在入库时刻可能承担引文的所有文本。 */
export function candidateQuotes(article: any): Array<{ quote: string; from: GateAlignedQuote["from"] }> {
  const out: Array<{ quote: string; from: GateAlignedQuote["from"] }> = [];
  const push = (value: unknown, from: GateAlignedQuote["from"]) => {
    const quote = String(value ?? "").trim();
    if (quote) out.push({ quote, from });
  };
  push(article?.summary, "summary");
  push(article?.title, "title");
  if (Array.isArray(article?.evidenceChain)) {
    for (const item of article.evidenceChain) {
      push(item?.quote, "chain");
      push(item?.sourceFact, "chain");
    }
  }
  // 同一句话可能在摘要与证据链里各出现一次，按归一化后的内容去重
  const seen = new Set<string>();
  return out.filter((item) => {
    const key = normalizeQuoteForMatch(item.quote);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * 用已经抓到的页面文本对齐这篇文章的引文。
 * `persist=false` 时只返回结论（单测与 dry-run 用），不写 source_checks。
 */
export function gateArticleEvidence(
  article: any,
  inspection: Partial<SourceInspectionResult> | null | undefined,
  options: { persist?: boolean; checkedBy?: string } = {}
): GateOutcome {
  const url = canonicalQuoteUrl(String(article?.sourceUrl || ""));
  if (!/^https?:\/\//i.test(url)) return { ...EMPTY };
  const pageText = String(inspection?.pageText || "").trim();
  if (!pageText) return { ...EMPTY, url };

  const outcome: GateOutcome = { url, aligned: [], deferred: [], skippedShort: 0 };
  const result = {
    // 判定只读这几个字段；补默认值让 verificationFor 的分支与在线核验一致。
    ...(inspection || {}),
    requestedUrl: String((inspection as any)?.requestedUrl || article?.sourceUrl || url),
    pageText,
  } as SourceInspectionResult;

  for (const candidate of candidateQuotes(article)) {
    if (normalizeQuoteForMatch(candidate.quote).length < QUOTE_MIN_MATCH_CHARS) {
      outcome.skippedShort += 1;
      continue;
    }
    const verdict = verificationFor(result, candidate.quote);
    if (verdict.status !== "quote_verified") {
      outcome.deferred.push({
        quote: candidate.quote,
        status: verdict.status,
        note: verdict.note,
      });
      continue;
    }
    const note = `${verdict.note}入库时按已抓取正文对齐（${options.checkedBy || "ingest"}）。`;
    outcome.aligned.push({
      quote: candidate.quote,
      fingerprint: quoteFingerprint(article.sourceUrl, candidate.quote),
      offset: verdict.offset,
      note,
      from: candidate.from,
    });
    if (options.persist === false) continue;
    const archived: VerificationOutcome = {
      id: "",
      status: "quote_verified",
      storedStatus: "quote_verified",
      offset: verdict.offset,
      note,
      contentHash: result.contentHash || null,
    };
    try {
      persistSourceCheck(sourceCheckKey(article.sourceUrl, candidate.quote), {
        ...result,
        status: archived.storedStatus,
        quote: candidate.quote,
        matchedOffset: archived.offset,
        matchedContext: archived.note,
        note: archived.note,
        verifiedAt: new Date().toISOString(),
        checkedBy: options.checkedBy || "ingest",
        pageText,
      });
    } catch (error) {
      // 闸门失败不能挡住入库：凭证没落下，后续在线核验仍会补上。
      console.error("[gate] 入库对齐留证失败：", error);
    }
  }
  return outcome;
}

/**
 * 闸门总入口：判定 + 留凭证 + 回写档位，并把结论摘要交给调用方写日志/返回体。
 * 任何一步失败都不抛出——入库路径不能因为证据对齐而中断。
 */
export function applyEvidenceGate(
  article: any,
  inspection: Partial<SourceInspectionResult> | null | undefined,
  options: { checkedBy?: string } = {}
): { outcome: GateOutcome; rowsUpdated: number; message: string } {
  const outcome = gateArticleEvidence(article, inspection, {
    persist: !NO_PERSIST,
    checkedBy: options.checkedBy || "ingest",
  });
  let rowsUpdated = 0;
  if (outcome.aligned.length && !NO_PERSIST && article?.id) {
    try {
      rowsUpdated = markEvidenceAligned({
        articleId: String(article.id),
        sourceUrl: String(article.sourceUrl || ""),
        quotes: outcome.aligned.map((item) => item.quote),
        note: outcome.aligned[0].note,
      });
    } catch (error) {
      console.error("[gate] 回写证据档位失败：", error);
    }
  }
  const message = outcome.aligned.length
    ? `入库对齐：${outcome.aligned.length} 条引文逐字命中（回写 ${rowsUpdated} 行证据），${outcome.deferred.length} 条待在线核验。`
    : outcome.url
      ? `入库对齐：${outcome.deferred.length} 条引文未在正文命中，保持原状态等在线核验。`
      : "入库对齐：无可比对的原文链接或正文。";
  return { outcome, rowsUpdated, message };
}

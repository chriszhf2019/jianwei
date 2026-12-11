/**
 * 从已保存正文中挑出与主张最贴近的逐字句子（3.0.15）。
 *
 * 目的：没有 AI 证据链时，证据引句原先用入库摘要/标题的转述，只能标 paraphrase，
 * 而自动核验只处理 linked/unverified——转述永远进不了核验队列。
 * 这里只在「已提取全文」的文章里工作，返回正文中的**原句**，不改写、不拼接；
 * 找不到足够贴近的句子就返回 null，调用方继续按转述处理。
 */

const BOILERPLATE =
  /责任编辑|版权声明|免责声明|扫码|关注我们|微信公众号|点击查看|原标题|来源：|本文来自|未经授权|转载请|相关阅读|广告|登录后|下载客户端|热门推荐/;

const SENTENCE_SPLIT = /(?<=[。！？；!?;])|\n+/;

function cjkBigrams(text: string): Set<string> {
  const compact = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
  const grams = new Set<string>();
  for (let i = 0; i < compact.length - 1; i += 1) grams.add(compact.slice(i, i + 2));
  return grams;
}

function overlapScore(sentence: string, claim: string): { shared: number; coverage: number } {
  const sentenceGrams = cjkBigrams(sentence);
  const claimGrams = cjkBigrams(claim);
  if (sentenceGrams.size === 0 || claimGrams.size === 0) return { shared: 0, coverage: 0 };
  let shared = 0;
  claimGrams.forEach((gram) => {
    if (sentenceGrams.has(gram)) shared += 1;
  });
  return { shared, coverage: shared / claimGrams.size };
}

export interface VerbatimQuoteOptions {
  /** 与主张共享的最少双字片段数，默认 5 */
  minShared?: number;
  /** 主张双字片段的最小覆盖率，默认 0.15 */
  minCoverage?: number;
  /** 与主张重合度的上限，默认 0.85：几乎就是主张本身的句子（常见于标题）不算证据 */
  maxCoverage?: number;
  /** 引句长度上限（字符），默认 180 */
  maxChars?: number;
}

/**
 * 返回正文中最能支持该主张的一整句原文；不满足阈值时返回 null。
 * 只取单句，避免跨句拼接制造原文里不存在的语句；
 * 与主张几乎重合的句子（通常是标题本身）被排除，防止「用标题证明标题」。
 */
export function extractVerbatimQuote(
  content: string | undefined | null,
  claimText: string | undefined | null,
  options: VerbatimQuoteOptions = {}
): string | null {
  const claim = String(claimText || '').trim();
  const text = String(content || '').trim();
  if (!claim || text.length < 60) return null;
  const minShared = options.minShared ?? 5;
  const minCoverage = options.minCoverage ?? 0.15;
  const maxCoverage = options.maxCoverage ?? 0.85;
  const maxChars = options.maxChars ?? 180;

  let best: { sentence: string; shared: number; coverage: number } | null = null;
  for (const raw of text.split(SENTENCE_SPLIT)) {
    const sentence = raw.replace(/\s+/g, ' ').trim();
    if (sentence.length < 16 || sentence.length > maxChars) continue;
    if (BOILERPLATE.test(sentence)) continue;
    const { shared, coverage } = overlapScore(sentence, claim);
    if (shared < minShared || coverage < minCoverage) continue;
    // 主张往往就来自标题；若某句几乎是主张原文（覆盖率过高），拿它当证据是循环论证。
    if (coverage > maxCoverage) continue;
    if (!best || shared > best.shared || (shared === best.shared && coverage > best.coverage)) {
      best = { sentence, shared, coverage };
    }
  }
  return best ? best.sentence : null;
}

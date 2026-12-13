/**
 * 引文比对的唯一口径（跨端共享，纯函数、同步、无依赖）。
 *
 * 站内原本只有服务端一份 `normalizeComparable`（src/server/sourceVerification.ts）。
 * 逐字核验要能同时用在：抓页比对（服务端）、证据档位现算（网页端与小程序端按语料
 * 重新聚类时）、以及核验结论的回填匹配。所以把"什么叫同一个字"下沉到共享层，
 * 服务端那一份改为调用这里，避免两处归一化规则漂移——那正是判据收敛前反复出现的病。
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (all, name) => NAMED_ENTITIES[String(name).toLowerCase()] ?? all);
}

/** 比对用归一化：解实体、转小写、去掉所有非字目非数字字符（标点与空白不参与逐字判定）。 */
export function normalizeQuoteForMatch(input: string): string {
  return decodeHtmlEntities(String(input || ''))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * 引文指纹：FNV-1a 双轨 32 位，输出 16 个十六进制字符。
 *
 * 服务端的 source_checks 主键用 sha256（node:crypto），浏览器里同步算不出来；
 * 这个指纹只用于"这条引文是否已被核验通过"的匹配，不是安全用途，
 * 因此两端都必须是同一个算法——所以放在共享层。
 */
/** 指纹用轻量 URL 规范化：去空白与结尾斜杠（两端存的路径常差一个斜杠）。 */
export function canonicalQuoteUrl(url?: string | null): string {
  return String(url || '').trim().replace(/\/+$/, '');
}

export function quoteFingerprint(url: string, quote: string): string {
  const input = `${canonicalQuoteUrl(url)}\n${normalizeQuoteForMatch(quote)}`;
  return `${fnv1a(input, 0x811c9dc5)}${fnv1a(input, 0x01000193)}`;
}

function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** 引句短于这个字数时不做逐字判定：短到会自然撞进任何正文里。 */
export const QUOTE_MIN_MATCH_CHARS = 12;

/** 引文是否逐字出现在（已归一化的）页面文本里。 */
export function quoteAppearsVerbatim(pageText: string, quote: string): boolean {
  const needle = normalizeQuoteForMatch(quote);
  if (needle.length < QUOTE_MIN_MATCH_CHARS) return false;
  return normalizeQuoteForMatch(pageText).includes(needle);
}

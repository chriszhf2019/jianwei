/**
 * 信源文本清洗（确定性，不改写事实）。
 *
 * 背景（3.0 验收第七轮 · 摘要忠实度抽样）：抽出的信源摘要里有两类“不是文章内容”的文字
 * 被当成摘要入库并展示——
 * 1. 未解码的 HTML 数字实体：解码函数此前只认 `&amp;` 等少数命名实体，
 *    `Meta&#8217;s`、`and&#8230;`、`&#039;` 原样进库；
 * 2. 信源自带的模板垃圾：Cloudflare 的 “Add your teaser here.”、
 *    WordPress 的 “The post … appeared first on …”、爱范儿的公众号推广尾注、
 *    Inside Higher Ed 的 “标题 + 日期 + Byline(s) 作者” 重复段。
 *
 * 这里只删除确认为模板的片段，不补写、不改写任何事实内容；
 * 清洗后若没有剩余内容，返回空串（调用方回退到标题或留空，不编造摘要）。
 */

/** 解码 HTML 实体：命名实体 + 十进制/十六进制数字实体（数字实体此前完全未处理）。 */
export function decodeHtmlEntities(text: string): string {
  return String(text || "")
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex: string) => fromCode(parseInt(hex, 16)))
    .replace(/&#([0-9]{1,7});/g, (_, dec: string) => fromCode(parseInt(dec, 10)))
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    // &amp; 最后替换，避免把已经解码出来的 & 再拼成实体
    .replace(/&amp;/g, "&");
}

function fromCode(code: number): string {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return "";
  // 代理区码位不单独输出
  if (code >= 0xd800 && code <= 0xdfff) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

const BOILERPLATE_RULES: Array<[RegExp, string]> = [
  // Cloudflare 博客的 CMS 占位提示（"Add your teaser here. It should complement the headline…"）
  [/add your teaser here\..*?(?:suggest an excerpt\.|$)/gi, " "],
  // WordPress 主题尾注（"The post X appeared first on Y."）；被截断成半句的也一并去掉
  [/\s*the post .{0,240}? appeared first on [^\n]{0,120}?(?:\.\s*|$)/gi, " "],
  [/\s*appeared first on[^\n]{0,120}$/gi, " "],
  // 爱范儿等公众号推广尾注
  [/\s*#?\s*欢迎关注[^#\n]{0,20}?(?:官方)?微信公众号[：:]?[^\n]*$/gi, " "],
  [/\s*更多精彩内容第一时间为您奉上[。！!]?\s*$/i, " "],
];

function normalizeForCompare(text: string): string {
  return String(text || "")
    .replace(/[\s\p{P}\p{S}]/gu, "")
    .toLowerCase();
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) return count;
    count += 1;
    from = at + needle.length;
  }
}

/**
 * 按句边界截断摘要（默认 500 字）。
 *
 * 旧实现直接 `slice(0, 500)`，全库 43% 的摘要停在半句（“and the peop…”）。
 * 这里优先在窗口后 40% 内找句末标点，其次是分号/逗号/空格，实在没有才硬截；
 * 只有硬截（句子被切断）时补一个“…”标明截断，句末截断不补任何字符。
 * 截断只减少文字，不补写内容。
 */
export function truncateAtSentence(text: string, max = 500): string {
  const value = String(text || "");
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const floor = Math.floor(max * 0.6);
  const tail = cut.slice(floor);
  const findLast = (chars: string): number => {
    for (let i = tail.length - 1; i >= 0; i -= 1) {
      if (chars.includes(tail[i])) return floor + i + 1;
    }
    return -1;
  };
  let at = findLast("。！？!?");
  const sentenceEnd = at > 0;
  if (at < 0) at = findLast("；;");
  if (at < 0) at = findLast("，,、");
  if (at < 0) at = findLast(" ");
  const body = (at > 0 ? cut.slice(0, at) : cut).trim();
  if (!body) return "";
  return sentenceEnd ? body : `${body}…`;
}

/**
 * 清洗信源摘要：去模板、去重复标题。
 * 返回空串表示“这条描述没有可展示的文章内容”，由调用方决定回退（通常只用标题）。
 */
export function cleanFeedSummary(text: string, title = ""): string {
  let value = decodeHtmlEntities(String(text || "")).replace(/\s+/g, " ").trim();
  if (!value) return "";

  // "Byline(s) 作者" 之后是署名重复段，直接截掉
  value = value.replace(/\s*byline\(s\)[\s\S]*$/i, " ");

  for (const [pattern, replacement] of BOILERPLATE_RULES) {
    value = value.replace(pattern, replacement);
  }
  value = value.replace(/\s+/g, " ").trim();
  if (!value) return "";

  const normTitle = normalizeForCompare(title);
  const normValue = normalizeForCompare(value);
  if (!normValue) return "";
  if (!normTitle) return value;

  // 摘要就是标题本身
  if (normValue === normTitle) return "";

  // “标题 + 日期 + 署名”重复两遍以上：去掉标题后没有实质内容
  const titleHits = countOccurrences(normValue, normTitle);
  if (titleHits >= 2 && normValue.length - titleHits * normTitle.length < 12) return "";

  // 摘要以标题开头（"标题 作者 日期 …"）：去掉标题前缀
  let strippedTitle = false;
  if (title && value.toLowerCase().startsWith(String(title).toLowerCase())) {
    value = value.slice(String(title).length).replace(/^[\s\-–—:：|·，,、；;。.！!？?]+/, "").trim();
    strippedTitle = true;
  }

  // Inside Higher Ed 等信源的固定格式："作者名 星期, 日期 - 时间"。
  // 去掉标题后若摘要以“作者名”开头，连作者一起去掉；正文中间出现的日期片段单独去掉。
  value = value
    .replace(
      /^(?:[A-Z][A-Za-z.'’-]+(?:\s+[A-Z][A-Za-z.'’-]+){0,2}\s+)?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),?\s*\d{1,2}\/\d{1,2}\/\d{4}(?:\s*-\s*\d{1,2}:\d{2}\s*[AP]M)?\s*/i,
      ""
    )
    .replace(
      /(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),?\s*\d{1,2}\/\d{1,2}\/\d{4}(?:\s*-\s*\d{1,2}:\d{2}\s*[AP]M)?/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
  if (!value) return "";
  // 清洗后剩下的仍是标题本身（署名/日期被剥掉后）
  if (normalizeForCompare(value) === normTitle) return "";
  // 去掉标题后只剩短署名片段且没有句读：没有可展示的实质内容。
  // 注意只对"确实剥掉了标题"的情况生效——中文快讯本身就可能很短（如“飞天茅台现在越来越像是日常消费品了”）。
  if (strippedTitle && value.length < 20 && !/[。！？.!?，,；;]/.test(value)) return "";
  return value;
}

/** ── 实体/裸标签残留 ───────────────────────────────────────────────
 * 入库路径已经解码，但历史语料是那次修复之前抓的，库里仍留着
 * `AI&#8217;s hidden storage bill` 这类原样实体（实测 6590 篇中 101 篇）。
 * 前端 cleanDisplayText 只做截断与空白、不解码，所以这些串会一路显示到界面，
 * 也会带进导出与小程序。
 */

/** 实体或裸标签残留的判定：命中才处理，保证幂等且不动正常文本。 */
const RESIDUE_RE = /&#x[0-9a-f]{1,6};|&#\d{1,7};|&(?:amp|quot|apos|nbsp|lt|gt);|<[a-zA-Z/!][^>]*>/i;

/** 参与修复的展示字段（实测残留只出现在 title / summary / sourceOccurrences[].title）。
 *  刻意不含引文类字段——那些要和正文快照做逐字比对与偏移定位，改写会让已通过的核验失效。 */
const TEXT_FIELDS = [
  "title",
  "subtitle",
  "summary",
  "coreQuote",
  "oneSentenceVerdict",
  "zhAnnotation",
] as const;

export function hasTextResidue(value: unknown): boolean {
  return typeof value === "string" && value.length > 0 && RESIDUE_RE.test(value);
}

/** 与入库一致的顺序：先解实体，再剥标签，最后收拢空白。 */
export function normalizeFeedText(value: string): string {
  if (!hasTextResidue(value)) return value;
  return decodeHtmlEntities(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 就地清理一篇文章的展示字段，返回被改动的字段数。 */
export function normalizeArticleTexts(article: any): number {
  if (!article || typeof article !== "object") return 0;
  let changed = 0;
  for (const field of TEXT_FIELDS) {
    const fixed = normalizeFeedText(article[field]);
    if (fixed !== article[field]) {
      article[field] = fixed;
      changed += 1;
    }
  }
  const occurrences = Array.isArray(article.sourceOccurrences) ? article.sourceOccurrences : [];
  for (const occurrence of occurrences) {
    if (!occurrence || typeof occurrence !== "object") continue;
    const fixed = normalizeFeedText(occurrence.title);
    if (fixed !== occurrence.title) {
      occurrence.title = fixed;
      changed += 1;
    }
  }
  return changed;
}

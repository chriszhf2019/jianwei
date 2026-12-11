/**
 * 语言判定工具：用于识别「英文原文新闻」，为中文读者补中文注释。
 *
 * 判定采用确定性启发式，不依赖任何在线模型，可在摄取（ingest）时零成本运行。
 * 规则原则：
 * - 明显含中文（CJK ≥ 3 字）→ 视为中文，不触发英文标注（避免「AI Agent 爆发」这类带英文术语的中文标题被误判）。
 * - 拉丁字母足够多且显著占优 → 视为英文。
 */

const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/g;
const LATIN_RE = /[A-Za-z]/g;

/** 文本中是否存在中文字符。 */
export function hasChinese(text: string): boolean {
  const s = String(text || '');
  return (s.match(CJK_RE) || []).length > 0;
}

/** 单段文本是否为「以英文为主」（少量中文不影响判定，但明显中文会否决）。 */
export function isPredominantlyEnglish(text: string): boolean {
  const s = String(text || '').trim();
  if (!s) return false;
  const cjk = (s.match(CJK_RE) || []).length;
  const latin = (s.match(LATIN_RE) || []).length;
  if (latin < 8) return false; // 拉丁字母太少，不足以构成英文新闻
  if (cjk >= 3) return false; // 明显含中文
  return latin > cjk * 2; // 拉丁字母显著占优
}

/**
 * 判断一篇文章是否为「英文原文新闻」。
 * 以标题为主：标题纯英文即判定；标题信息不足时，再看摘要是否为纯英文。
 */
export function isEnglishNews(title = '', summary = ''): boolean {
  const t = String(title || '').trim();
  if (isPredominantlyEnglish(t)) return true;
  if (hasChinese(t)) return false; // 标题已含中文，判定为中文新闻
  return isPredominantlyEnglish(String(summary || ''));
}

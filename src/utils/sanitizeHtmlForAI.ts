/**
 * HTML 正文提取与防提示注入清洗。
 *
 * 参考 Scrapling 的 `_sanitize_for_ai` + `_strip_noise_tags`（用 TS 重写，无 DOM 解析依赖）：
 * 抓回的网页在喂给模型或做引句核验前，必须清除以下四类内容：
 *   ① CSS 隐藏 / aria-hidden / hidden 属性 / <template> 里的隐藏内容（提示注入常见载体）；
 *   ② 零宽字符（​-‍、﻿、⁠、᠎）；
 *   ③ 控制字符（除 \n \t 外）；
 *   ④ 脚本/导航/页脚/侧栏/表单等噪声标签。
 *
 * 只做确定性清洗，纯文本输入原样保留（无标签则无副作用）。
 */

const ZWC_PATTERN = /[​‌‍﻿⁠᠎]/g; // 零宽字符
const CONTROL_CHARS_PATTERN = /[\x00-\x08\x0b\x0c\x0e-\x1f]/g;
const COMMENT_PATTERN = /<!--[\s\S]*?-->/g;

/** 噪声容器：整块丢弃。 */
const NOISE_TAGS_PATTERN =
  /<(script|style|noscript|svg|iframe|template|nav|footer|aside|form|button|select|textarea)[^>]*>[\s\S]*?<\/\1>/gi;

/**
 * 有闭合标签的容器标签白名单：隐藏元素删除只用这些标签匹配，
 * 避免 `<input>` / `<img>` / `<br>` 等自闭合标签导致 `<\/\1>` 匹配不到而过度删除。
 */
const CONTAINER_TAG =
  '(?:span|div|p|section|article|li|ul|ol|td|th|tr|a|em|strong|b|i|h[1-6]|blockquote|code|pre|label|small)';

/** 隐藏属性元素：aria-hidden="true" 或 hidden。 */
const HIDDEN_ATTR_PATTERN = new RegExp(
  `<(${CONTAINER_TAG})\\b[^>]*\\b(?:aria-hidden\\s*=\\s*["']true["']|hidden(?:\\s|=|>))[^>]*>[\\s\\S]*?<\\/\\1>`,
  'gi'
);

/** 内联样式隐藏：display:none / visibility:hidden。 */
const HIDDEN_STYLE_PATTERN = new RegExp(
  `<(${CONTAINER_TAG})\\b[^>]*\\bstyle\\s*=\\s*["'][^"']*(?:display\\s*:\\s*none|visibility\\s*:\\s*hidden)[^"']*["'][^>]*>[\\s\\S]*?<\\/\\1>`,
  'gi'
);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** 极简 HTML 实体解码（与 sourceVerification 内部实现同口径）。 */
export function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (all, name) => NAMED_ENTITIES[String(name).toLowerCase()] ?? all);
}

/** 判断输入是否像 HTML（含标签），用于决定是否需要清洗。 */
export function looksLikeHtml(input: string): boolean {
  return /<[a-z!][^>]*>/i.test(String(input || ''));
}

/**
 * 防注入清洗：去掉注释、隐藏元素、零宽字符、控制字符。
 * 输入 HTML，输出 HTML；纯文本输入原样返回。
 */
export function sanitizeHtmlForAI(html: string): string {
  return String(html || '')
    .replace(COMMENT_PATTERN, ' ')
    .replace(NOISE_TAGS_PATTERN, ' ')
    .replace(HIDDEN_STYLE_PATTERN, ' ')
    .replace(HIDDEN_ATTR_PATTERN, ' ')
    .replace(ZWC_PATTERN, '')
    .replace(CONTROL_CHARS_PATTERN, '');
}

/**
 * 正文提取：清洗 → 去噪声标签 → 转纯文本 → 归一化空白。
 */
export function extractMainText(html: string): string {
  const cleaned = sanitizeHtmlForAI(html);
  return decodeHtmlEntities(
    cleaned
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|section|article|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ +\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

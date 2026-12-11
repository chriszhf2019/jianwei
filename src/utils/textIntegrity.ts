/**
 * 文本完整性校验与展示清洗。
 *
 * 新闻 RSS 摘要经常在句子中间被截断（如“预算为”），如果直接展示，
 * 会在多个模块里反复出现“烂尾句”。这里做确定性处理：
 * - looksTruncated：判断结尾是否像未完成（虚词结尾、悬空引号/括号、逗号结尾）；
 * - cleanDisplayText：能回退到最后一个完整句子就回退，否则去掉悬空标点并加省略号。
 *
 * 只做展示层清洗，不改写事实内容。
 */

const SENTENCE_END_RE = /[。！？!?；;]/;
const INCOMPLETE_TAIL_RE =
  /(?:为|的|和|与|及|或|是|在|对|从|据|称|表示|显示|认为|预计|约|近|超|达|至|把|将|被|让|向|以|而|但|且|并|后|前|时|中|内|外|上|下|里|了|着|过)$/;
const DANGLING_OPEN_RE = /[“"‘'（(《【\[「『]$/;
const DANGLING_PUNCT_RE = /[，,、：:；;…]+$/;

function countOccurrences(text: string, char: string): number {
  return text.split(char).length - 1;
}

/** 结尾是否像被截断（不保证 100% 准确，只用于展示层降级）。 */
export function looksTruncated(text: string): boolean {
  const value = String(text || '').trim();
  if (!value) return false;
  if (SENTENCE_END_RE.test(value.slice(-1))) return false;
  if (DANGLING_OPEN_RE.test(value)) return true;
  if (INCOMPLETE_TAIL_RE.test(value)) return true;
  if (DANGLING_PUNCT_RE.test(value)) return true;
  // 常见成对符号不闭合
  const pairs: Array<[string, string]> = [
    ['“', '”'],
    ['（', '）'],
    ['(', ')'],
    ['《', '》'],
    ['【', '】'],
    ['[', ']'],
  ];
  for (const [left, right] of pairs) {
    if (countOccurrences(value, left) > countOccurrences(value, right)) return true;
  }
  return false;
}

/**
 * 清洗展示文本：
 * - 压缩空白；
 * - 截断时优先回退到最后一个完整句子；
 * - 仍超长则按句子边界截断并加省略号；
 * - 绝不补写原文没有的内容。
 */
export function cleanDisplayText(text: string, maxLength = 220): string {
  let value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return '';

  if (looksTruncated(value)) {
    // 优先回退到最后一个完整分句边界（句号/逗号/分号等），保留尽可能多的完整信息。
    const lastBreak = Math.max(
      value.lastIndexOf('。'),
      value.lastIndexOf('！'),
      value.lastIndexOf('？'),
      value.lastIndexOf('!'),
      value.lastIndexOf('?'),
      value.lastIndexOf('；'),
      value.lastIndexOf('，'),
      value.lastIndexOf(','),
      value.lastIndexOf('、'),
      value.lastIndexOf('：')
    );
    if (lastBreak >= 0) {
      value = value.slice(0, lastBreak + 1).replace(/[，,、：:；;\s]+$/, '');
    } else {
      value = value.replace(INCOMPLETE_TAIL_RE, '').replace(DANGLING_PUNCT_RE, '').trim();
    }
  }

  if (value.length > maxLength) {
    const cut = value.slice(0, maxLength);
    const lastSentenceEnd = Math.max(
      cut.lastIndexOf('。'),
      cut.lastIndexOf('！'),
      cut.lastIndexOf('？'),
      cut.lastIndexOf('!'),
      cut.lastIndexOf('?'),
      cut.lastIndexOf('；')
    );
    value =
      lastSentenceEnd >= 40
        ? cut.slice(0, lastSentenceEnd + 1)
        : `${cut.replace(/[，,、：:；;\s]+$/, '')}…`;
  }

  return value;
}

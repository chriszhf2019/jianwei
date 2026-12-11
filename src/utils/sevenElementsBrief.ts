// 七要素简报共享工具：详情「七要素事实」页与「简报卡」同源，保证口径一致。

import { NewsArticle } from '../types';

/**
 * 把 7W 合成一段干净的中文速读（用于简报/正文叙事）。
 * 注意：这里只负责“可读的连续文本”，详情页七要素表直接逐项渲染，不再复读这段。
 * 旧实现输出【主体：…】动因：… 这类代码拼接痕迹，已废弃。
 */
export function composeModel(se: NonNullable<NewsArticle['sevenElements']>): string {
  const clean = (value?: string) =>
    String(value || '')
      .trim()
      .replace(/[。；;，,、\s]+$/, '');
  const sentences: string[] = [];
  const push = (prefix: string, value?: string) => {
    const text = clean(value);
    if (text) sentences.push(`${prefix}${text}。`);
  };

  push('', se.what);
  push('核心主体为', se.who);
  push('时间节点为', se.when);
  push('涉及范围为', se.where);
  push('其深层动因在于', se.why);
  push('推进路径为', se.how);
  push('终局影响是', se.soWhat);

  return sentences.join('');
}

/** 7W 简报条目（用于简报卡的单行速读列表）：顺序与七要素页一致 */
export const SEVEN_W_ITEMS: Array<{ key: keyof NonNullable<NewsArticle['sevenElements']>; label: string; color: string }> = [
  { key: 'what', label: '发生了什么', color: 'bg-[#E3120B]' },
  { key: 'who', label: '涉及主体', color: 'bg-[#0284C7]' },
  { key: 'when', label: '时间', color: 'bg-amber-500' },
  { key: 'where', label: '空间', color: 'bg-emerald-600' },
  { key: 'why', label: '动因', color: 'bg-purple-600' },
  { key: 'how', label: '路径', color: 'bg-blue-600' },
  { key: 'soWhat', label: '格局影响', color: 'bg-red-600' },
];

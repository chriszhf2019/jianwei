/**
 * 事件发生时间的确定性提取（3.0 增量 · 双时间线）。
 *
 * 只从标题里提取「明示日期」，绝不用文章发布时间代替事件发生时间：
 *   · 支持 2026年11月24日 / 2026-11-24 / 11月24日 三种写法；
 *   · 早报、晚报、盘点、速览等资讯汇编标题一律跳过（那是日期标签，不是事件时间）；
 *   · 无明示日期就不生成，不推测。
 */
const DIGEST_TITLE = /早报|晚报|日报|晨报|周报|月报|快报合集|速览|盘点|精选|汇总|回顾|简报|要闻|一览/;

const FULL_DATE_PATTERNS = [
  /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/,
  /(\d{4})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(\d{1,2})(?!\d)/,
];

// 中文标题常写成「11 月 27 日」（数字与月/日之间带空格），空格必须容忍。
const PARTIAL_DATE_PATTERN = /(\d{1,2})\s*月\s*(\d{1,2})\s*日/;

/**
 * 不足年份的日期按「离发布时间最近的那一年」定年：
 * 偏差超过半年才认为跨年（12 月发「1月2日」记次年，1 月发「12月31日」记上一年），
 * 几天后的未来日期（预告类事件）保持当年，不再被倒推一年。
 */
const HALF_YEAR_MS = 183 * 24 * 3600 * 1000;

function localMidnightIso(year: number, month: number, day: number): string | null {
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  // 中文媒体按北京时间发布，事件日期按当日 00:00（+08:00）记，再存为 UTC。
  return new Date(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T00:00:00+08:00`).toISOString();
}

export interface ExplicitEventTime {
  at: string;
  matched: string;
}

export function extractExplicitEventTime(
  title: string,
  referenceIso?: string | null,
): ExplicitEventTime | null {
  const text = String(title || '').trim();
  if (!text || DIGEST_TITLE.test(text)) return null;

  const referenceTs = referenceIso ? Date.parse(referenceIso) : Date.now();
  const reference = new Date(Number.isFinite(referenceTs) ? referenceTs : Date.now());
  const referenceYear = reference.getUTCFullYear() + 0; // 仅用于推断年份

  for (const pattern of FULL_DATE_PATTERNS) {
    const match = text.match(pattern);
    if (!match) continue;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 2000 || year > 2100) return null;
    const at = localMidnightIso(year, month, day);
    if (!at) return null;
    if (Math.abs(Date.parse(at) - reference.getTime()) > 5 * 365 * 24 * 3600 * 1000) return null;
    return { at, matched: match[0] };
  }

  const partial = text.match(PARTIAL_DATE_PATTERN);
  if (!partial) return null;
  const month = Number(partial[1]);
  const day = Number(partial[2]);
  let year = referenceYear;
  let at = localMidnightIso(year, month, day);
  if (!at) return null;
  const gap = Date.parse(at) - reference.getTime();
  if (gap < -HALF_YEAR_MS) {
    // 12 月发布的「1月2日」指的是次年。
    year += 1;
    at = localMidnightIso(year, month, day);
    if (!at) return null;
  } else if (gap > HALF_YEAR_MS) {
    // 1 月发布的「12月31日」指的是上一年。
    year -= 1;
    at = localMidnightIso(year, month, day);
    if (!at) return null;
  }
  if (reference.getTime() - Date.parse(at) > 5 * 365 * 24 * 3600 * 1000) return null;
  return { at, matched: partial[0] };
}

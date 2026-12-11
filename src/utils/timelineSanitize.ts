/**
 * “在此之前”时间轴清洗：确定性过滤 + 日期精度修正。
 *
 * 硬规则：
 * - 节点必须严格早于当前事件；未来节点直接移除；
 * - 禁止把本条新闻自身当作前情节点；
 * - 可核实的公共事件用已知精确日期覆盖“约XX年”；
 * - 剩余年份级日期去掉“约”字，并标记 precision=year，前端如实展示粒度。
 */
import { parseArticleDate } from './articleTime';

export interface TimelineNode {
  date: string;
  event: string;
  relevance: string;
  thread?: string;
  precision?: 'day' | 'month' | 'year';
}

export interface TimelineSanitizeContext {
  eventDate?: string | null;
  articleTitle?: string;
}

export interface TimelineSanitizeResult {
  nodes: TimelineNode[];
  removed: number;
  approximateDates: number;
}

/** 已核实的公共事件日期：只覆盖有明确公开日期的事件，不做臆测。 */
const KNOWN_EVENT_DATES: Array<{ pattern: RegExp; date: string; thread?: string }> = [
  { pattern: /艾尔登法环.*(发售|上市)|Elden Ring.*(release|launch)/i, date: '2022-02-25', thread: '标的史' },
  { pattern: /《?内战》?.*(上映|票房)|Civil War.*(release|box office)/i, date: '2024-04-12', thread: '主体史' },
  {
    pattern: /瞬息全宇宙|Everything Everywhere All at Once/i,
    date: '2022-03-25',
    thread: '主体史',
  },
  { pattern: /最后生还者.*(HBO|剧集)|The Last of Us.*HBO/i, date: '2023-01-15', thread: '行业史' },
  { pattern: /辐射.*(亚马逊|剧集)|Fallout.*Amazon/i, date: '2024-04-10', thread: '行业史' },
];

function normalize(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function parseDateLoose(value: string): number | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const direct = parseArticleDate(raw);
  if (direct !== null) return direct;
  const cleaned = raw
    .replace(/[约≈大概左右]/g, '')
    .replace(/年/g, '-')
    .replace(/月/g, '-')
    .replace(/日/g, '')
    .replace(/-+$/, '');
  const parsed = parseArticleDate(cleaned);
  if (parsed !== null) return parsed;
  const year = raw.match(/(20\d{2})/);
  return year ? new Date(Number(year[1]), 0, 1).getTime() : null;
}

function precisionOf(date: string): 'day' | 'month' | 'year' {
  if (/20\d{2}[-/]\d{1,2}[-/]\d{1,2}/.test(date)) return 'day';
  if (/20\d{2}[-/]\d{1,2}/.test(date) || /20\d{2}\s*年\s*\d{1,2}\s*月/.test(date)) return 'month';
  return 'year';
}

export function sanitizeBackstoryTimeline(
  timeline: TimelineNode[] | undefined,
  context: TimelineSanitizeContext = {}
): TimelineSanitizeResult {
  if (!Array.isArray(timeline)) return { nodes: [], removed: 0, approximateDates: 0 };

  const eventTs = parseArticleDate(context.eventDate || '') ?? Date.now();
  const eventYear = new Date(eventTs).getFullYear();
  const titleKey = normalize(context.articleTitle || '').slice(0, 18);
  const seen = new Set<string>();
  const nodes: TimelineNode[] = [];
  let removed = 0;
  let approximateDates = 0;

  for (const raw of timeline) {
    const event = String(raw?.event || '').trim();
    let date = String(raw?.date || '').trim();
    const relevance = String(raw?.relevance || '').trim();
    if (!event || !date) {
      removed += 1;
      continue;
    }

    let thread = raw.thread;
    for (const known of KNOWN_EVENT_DATES) {
      if (!known.pattern.test(event) && !known.pattern.test(relevance)) continue;
      if (!/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(date)) {
        date = known.date;
      }
      thread = thread || known.thread;
      break;
    }

    const wasApproximate = /[约大概左右]/.test(date);
    date = date.replace(/^[约≈大概左右\s]+/, '').trim();
    if (wasApproximate) approximateDates += 1;

    const ts = parseDateLoose(date);
    if (ts !== null && ts >= eventTs) {
      removed += 1;
      continue;
    }

    // 禁止把本条新闻自身当作前情
    const nodeKey = normalize(event);
    if (titleKey && nodeKey.includes(titleKey)) {
      removed += 1;
      continue;
    }
    if (/本条新闻|本次新闻|本文报道|本次报道|本篇报道|本篇新闻|直接来源|直接触发点/.test(relevance)) {
      removed += 1;
      continue;
    }

    // 无法解析日期时，只保留明确早于事件年份的节点
    if (ts === null) {
      const year = Number((date.match(/(20\d{2})/) || [])[1] || 0);
      if (!year || year >= eventYear) {
        removed += 1;
        continue;
      }
    }

    const key = `${normalize(date)}|${nodeKey}`;
    if (seen.has(key)) {
      removed += 1;
      continue;
    }
    seen.add(key);
    nodes.push({
      date,
      event,
      relevance,
      ...(thread ? { thread } : {}),
      precision: precisionOf(date),
    });
  }

  nodes.sort((a, b) => {
    const ta = parseDateLoose(a.date) ?? Number.MAX_SAFE_INTEGER;
    const tb = parseDateLoose(b.date) ?? Number.MAX_SAFE_INTEGER;
    return ta - tb;
  });

  return { nodes: nodes.slice(0, 8), removed, approximateDates };
}

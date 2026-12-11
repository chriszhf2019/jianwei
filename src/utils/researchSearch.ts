import type { ResearchCase } from './researchCase';

/**
 * 本机研究案的检索：问题、标题、实体、信源、解释（为什么/还缺什么/下一步）、
 * 证据标题与摘要、未知项、随手笔记都能搜到。
 * 与文章检索不同，这里只搜本机已保存的研究案，不碰服务端数据。
 */

export interface ResearchCaseHit {
  researchCase: ResearchCase;
  score: number;
  hitReasons: string[];
  matchedSnippet: string;
}

function snippetOf(text: string, query: string, max = 90): string {
  const trimmed = (text || '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  const idx = lower.indexOf(query);
  if (idx === -1) return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
  const start = Math.max(0, idx - 30);
  const end = Math.min(trimmed.length, idx + query.length + max - 30);
  return `${start > 0 ? '…' : ''}${trimmed.slice(start, end)}${end < trimmed.length ? '…' : ''}`;
}

export function searchResearchCases(query: string, cases: ResearchCase[]): ResearchCaseHit[] {
  const q = query.trim().toLowerCase();
  if (!q || cases.length === 0) return [];

  const hits: ResearchCaseHit[] = [];

  for (const researchCase of cases) {
    let score = 0;
    const reasons = new Set<string>();
    let snippet = '';

    const take = (text: string | undefined, weight: number, reason: string) => {
      if (!text) return;
      if (!text.toLowerCase().includes(q)) return;
      score += weight;
      reasons.add(reason);
      if (!snippet) snippet = snippetOf(text, q);
    };

    take(researchCase.title, 100, '标题');
    take(researchCase.question, 70, '研究问题');
    for (const entity of researchCase.entities) take(entity, 45, '实体');
    for (const source of researchCase.sources) take(source, 35, '信源');
    take(researchCase.explanation.why, 40, '为什么');
    take(researchCase.explanation.missing, 30, '还缺什么');
    take(researchCase.explanation.next, 30, '下一步');
    for (const unknown of researchCase.unknowns) take(unknown, 20, '未知项');
    for (const evidence of researchCase.evidence) {
      take(evidence.title, 25, '证据');
      take(evidence.summary, 15, '证据摘要');
      take(evidence.sourceName, 15, '证据信源');
    }
    take(researchCase.notes, 20, '笔记');

    if (score === 0) continue;
    hits.push({
      researchCase,
      score,
      hitReasons: Array.from(reasons),
      matchedSnippet: snippet || researchCase.question || researchCase.title,
    });
  }

  return hits.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    return Date.parse(right.researchCase.updatedAt) - Date.parse(left.researchCase.updatedAt);
  });
}

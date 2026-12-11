import type { NewsArticle } from '../types';
import { articleSortTime } from './articleTime';

export type ScenarioEvidenceField = 'title' | 'summary' | 'verdict' | 'tags' | 'entities';

export interface ScenarioEvidenceHit {
  article: NewsArticle;
  matchedTerms: string[];
  matchedIn: ScenarioEvidenceField[];
}

function normalize(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsTerm(text: string, term: string): boolean {
  if (!text || !term) return false;
  if (/^[a-z0-9][a-z0-9 .+#/_-]*$/i.test(term)) {
    return new RegExp(`(^|[^a-z0-9])${escapeRegExp(term)}(?=$|[^a-z0-9])`, 'i').test(text);
  }
  return text.includes(term);
}

/** 只做逐字命中；命中词与字段都会保留，供界面解释为什么相关。 */
export function matchScenarioEvidence(
  articles: NewsArticle[],
  terms: string[]
): ScenarioEvidenceHit[] {
  const termPairs = Array.from(
    new Map(
      terms
        .map((term) => term.trim())
        .filter((term) => term.length >= 2)
        .map((term) => [normalize(term), term] as const)
    ).entries()
  );
  if (termPairs.length === 0) return [];

  return articles
    .map((article): ScenarioEvidenceHit | null => {
      const fields: Record<ScenarioEvidenceField, string> = {
        title: normalize(article.title),
        summary: normalize(`${article.summary || ''} ${article.content || ''}`),
        verdict: normalize(`${article.oneSentenceVerdict || ''} ${article.subtitle || ''}`),
        tags: normalize([
          ...(article.tags || []),
          ...(article.relationTags || []),
          article.category || '',
        ].join(' ')),
        entities: normalize(
          (article.entityMentions || [])
            .map((entity) => `${entity.name || ''} ${entity.surface || ''}`)
            .join(' ')
        ),
      };

      const matchedPairs = termPairs.filter(([normalizedTerm]) =>
        Object.values(fields).some((text) => containsTerm(text, normalizedTerm))
      );
      const matchedTerms = matchedPairs.map(([, displayTerm]) => displayTerm);
      if (matchedTerms.length === 0) return null;

      const matchedIn = (Object.keys(fields) as ScenarioEvidenceField[]).filter((field) =>
        matchedPairs.some(([normalizedTerm]) => containsTerm(fields[field], normalizedTerm))
      );

      return { article, matchedTerms, matchedIn };
    })
    .filter((hit): hit is ScenarioEvidenceHit => Boolean(hit))
    .sort((a, b) => articleSortTime(b.article) - articleSortTime(a.article));
}

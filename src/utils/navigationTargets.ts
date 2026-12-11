import type { NewsArticle } from '../types';

export interface ArticleReference {
  id?: string | null;
  title?: string | null;
}

export type ArticleResolution =
  | { status: 'found'; article: NewsArticle }
  | { status: 'missing' }
  | { status: 'ambiguous'; count: number };

export function normalizeArticleReference(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, ' ')
    .trim()
    .toLocaleLowerCase();
}

/**
 * Resolve links from widgets without relying on a loose first `includes` hit.
 * IDs must match exactly. Titles prefer exact normalized matches, then a unique
 * containment match for abbreviated headlines. Ambiguous titles remain errors.
 */
export function resolveArticleReference(
  articles: NewsArticle[],
  reference: ArticleReference
): ArticleResolution {
  const id = String(reference.id || '').trim();
  if (id) {
    const byId = articles.find((article) => article.id === id);
    return byId ? { status: 'found', article: byId } : { status: 'missing' };
  }

  const title = normalizeArticleReference(reference.title);
  if (!title) return { status: 'missing' };

  const exact = articles.filter(
    (article) => normalizeArticleReference(article.title) === title
  );
  if (exact.length === 1) return { status: 'found', article: exact[0] };
  if (exact.length > 1) return { status: 'ambiguous', count: exact.length };

  // Short fragments are too easy to collide with unrelated headlines.
  if (title.length < 12) return { status: 'missing' };
  const contained = articles.filter((article) => {
    const candidate = normalizeArticleReference(article.title);
    return candidate.includes(title) || title.includes(candidate);
  });
  if (contained.length === 1) return { status: 'found', article: contained[0] };
  if (contained.length > 1) return { status: 'ambiguous', count: contained.length };
  return { status: 'missing' };
}

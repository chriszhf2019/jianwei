import type { EventBundle } from './decisionWorkflow';
import { getArticleRelationTags, NEWS_RELATION_TAGS } from './newsRelations';
import { locatePlace } from './worldGeo';
import { relatedPriorEvents } from './todayPanorama';

export type RelationNodeType = 'mechanism' | 'place' | 'impact' | 'source' | 'related';

export interface RelationNode {
  id: string;
  type: RelationNodeType;
  label: string;
  detail?: string;
  /** 关联事件节点可点击进入档案 */
  eventId?: string;
}

const RELATION_LABELS = new Map(NEWS_RELATION_TAGS.map((definition) => [definition.id, definition.label]));

function shortLabel(text: string, max = 10): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/**
 * 事件关联图的数据：中心是事件本身，周围只放站内确有的字段——
 * 涉及机制、地点、影响范围、报道来源、词面重合的过去事件。
 * 不推断因果，也不把「同时出现」画成「导致」。
 */
export function buildEventRelations(bundle: EventBundle, history: EventBundle[] = []): RelationNode[] {
  const nodes: RelationNode[] = [];
  const seen = new Set<string>();
  const push = (node: RelationNode) => {
    const key = `${node.type}:${node.label}`;
    if (seen.has(key)) return;
    seen.add(key);
    nodes.push(node);
  };

  const mechanisms = new Set<string>();
  for (const article of bundle.articles) {
    for (const id of getArticleRelationTags(article)) {
      const label = RELATION_LABELS.get(id as (typeof NEWS_RELATION_TAGS)[number]['id']) || String(id);
      mechanisms.add(label);
    }
  }
  for (const label of [...mechanisms].slice(0, 3)) {
    push({ id: `mechanism-${label}`, type: 'mechanism', label });
  }

  const text = `${bundle.event.canonicalTitle} ${bundle.event.summary}`;
  const place = locatePlace(text);
  if (place) push({ id: `place-${place.id}`, type: 'place', label: place.name });

  const impacts = new Set<string>();
  for (const article of bundle.articles) {
    const scope = String(article.impactScope || '').trim();
    if (scope) impacts.add(scope);
  }
  for (const scope of [...impacts].slice(0, 2)) {
    push({ id: `impact-${scope}`, type: 'impact', label: `影响：${scope}` });
  }

  const sources = [...new Set(bundle.articles.map((article) => article.sourceName).filter(Boolean))];
  for (const source of sources.slice(0, 2)) {
    push({ id: `source-${source}`, type: 'source', label: shortLabel(source) });
  }

  for (const match of relatedPriorEvents(bundle, history, { limit: 2 })) {
    const at = new Date(match.bundle.event.firstSeenAt);
    const date = Number.isNaN(at.getTime()) ? '' : `${at.getMonth() + 1}-${String(at.getDate()).padStart(2, '0')}`;
    const sharedLabel = [...match.shared].sort((left, right) => right.length - left.length)[0];
    push({
      id: `related-${match.bundle.event.id}`,
      type: 'related',
      label: shortLabel(match.bundle.event.canonicalTitle),
      detail: `${date}${sharedLabel ? ` · 共同词 ${sharedLabel}` : ''}`,
      eventId: match.bundle.event.id,
    });
  }

  return nodes;
}

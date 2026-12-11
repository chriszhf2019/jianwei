/**
 * 地区页「主体抽样 / 组合聚合」的纯派生逻辑。
 * 抽到这里是为了能被单测直接覆盖（输入校验、空态、重复调用结果稳定），
 * 组件只负责渲染，避免口径散落在 JSX 中。
 */
import type { NewsArticle } from '../types';
import { SECTOR_TAXONOMY, detectSectors } from './sectorTaxonomy';
import {
  inferDefaultEntityMentions,
  inferDefaultRegionMentions,
  primaryRegionMention,
} from './regionSemantics';

export interface EntitySampleItem {
  id: string;
  title: string;
  summary: string;
}

export interface ComboItem {
  key: string;
  partA: string;
  partB: string;
  count: number;
  articleIds: string[];
}

export interface ComboAggregateResult {
  regionEntity: ComboItem[];
  entitySector: ComboItem[];
}

export interface EntityResultLike {
  id?: string;
  entities: Array<{ id?: string; name: string; type: string; confidence: number }>;
}

/** 抽样送 AI 标注的条目：优先外部语料，且必须有标题；最多 limit 条（取最新）。 */
export function pickEntitySampleArticles(articles: NewsArticle[], limit = 24): EntitySampleItem[] {
  const candidates = articles.filter((a) => a.isExternal && String(a.title || '').trim());
  const list = candidates.length > 0 ? candidates : articles.filter((a) => String(a.title || '').trim());
  return list
    .slice(-limit)
    .map((a) => ({ id: String(a.id), title: a.title, summary: a.summary || '' }));
}

/** 主体 × 地区、主体 × 赛道的共现频次。非法实体（空名）直接跳过，结果按次数倒序。 */
export function buildComboAggregate(articles: NewsArticle[], limit = 8): ComboAggregateResult {
  const sectorNameMap = new Map(SECTOR_TAXONOMY.map((s) => [s.id, s.name]));
  const regionEntityMap = new Map<string, { partA: string; partB: string; count: number; articleIds: Set<string> }>();
  const entitySectorMap = new Map<string, { partA: string; partB: string; count: number; articleIds: Set<string> }>();

  for (const article of articles) {
    const rList =
      article.regionMentions && article.regionMentions.length > 0
        ? article.regionMentions
        : inferDefaultRegionMentions(article);
    const eList =
      article.entityMentions && article.entityMentions.length > 0
        ? article.entityMentions
        : inferDefaultEntityMentions(article);
    const topRegion = primaryRegionMention(rList) || rList[0];
    const sectors = detectSectors(article);

    for (const entity of eList) {
      const name = String(entity?.name || '').trim();
      if (!name) continue;
      if (topRegion) {
        const comboKey = `${topRegion.region} × ${name}`;
        const existing = regionEntityMap.get(comboKey) || {
          partA: topRegion.region,
          partB: name,
          count: 0,
          articleIds: new Set<string>(),
        };
        existing.count += 1;
        existing.articleIds.add(article.id);
        regionEntityMap.set(comboKey, existing);
      }
      for (const sectorId of sectors) {
        const sectorName = sectorNameMap.get(sectorId) || sectorId;
        const comboKey = `${name} × ${sectorName}`;
        const existing = entitySectorMap.get(comboKey) || {
          partA: name,
          partB: sectorName,
          count: 0,
          articleIds: new Set<string>(),
        };
        existing.count += 1;
        existing.articleIds.add(article.id);
        entitySectorMap.set(comboKey, existing);
      }
    }
  }

  const toItems = (map: typeof regionEntityMap): ComboItem[] =>
    [...map.entries()]
      .map(([key, value]) => ({
        key,
        partA: value.partA,
        partB: value.partB,
        count: value.count,
        articleIds: [...value.articleIds],
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);

  return {
    regionEntity: toItems(regionEntityMap),
    entitySector: toItems(entitySectorMap),
  };
}

/** 主体聚合：按 id（缺省用名称）归并，累加置信度，非法条目跳过，按权重倒序。 */
export function buildEntityAggregate(
  results: EntityResultLike[],
  limit = 10
): Array<[string, { name: string; weight: number; type: string }]> {
  const map = new Map<string, { name: string; weight: number; type: string }>();
  for (const result of results) {
    for (const entity of result?.entities || []) {
      const name = String(entity?.name || '').trim();
      if (!name) continue;
      const key = entity.id || name;
      const confidence = Math.max(0, Math.min(1, Number(entity?.confidence) || 0));
      const current = map.get(key) || { name, weight: 0, type: String(entity?.type || '其他') };
      current.weight += confidence;
      map.set(key, current);
    }
  }
  return [...map.entries()].sort((a, b) => b[1].weight - a[1].weight).slice(0, limit);
}

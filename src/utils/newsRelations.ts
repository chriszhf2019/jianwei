import type { NewsArticle } from '../types';

export type NewsRelationTag =
  | 'policy'
  | 'regulation'
  | 'supply_chain'
  | 'geopolitics'
  | 'earnings'
  | 'corporate_event';

export interface NewsRelationDefinition {
  id: NewsRelationTag;
  label: string;
  description: string;
  keywords: string[];
}

export const NEWS_RELATION_TAGS: NewsRelationDefinition[] = [
  {
    id: 'policy',
    label: '政策',
    description: '政府、部委、央行或国际组织的政策方向与公共决策。',
    keywords: ['政策', '规划', '指导意见', '行动计划', '白宫', '国务院', '部委', '欧盟委员会', '央行', '财政', 'policy', 'government', 'legislation', 'central bank', 'treasury', 'white house', 'european commission'],
  },
  {
    id: 'regulation',
    label: '监管',
    description: '许可、审查、处罚、合规、反垄断与法律规则变化。',
    keywords: ['监管', '合规', '处罚', '反垄断', '审查', '许可证', '法案', '条例', '诉讼', '禁令', '备案', 'regulation', 'regulatory', 'compliance', 'antitrust', 'probe', 'investigation', 'fine', 'penalty', 'lawsuit', 'court', 'ban', 'license'],
  },
  {
    id: 'supply_chain',
    label: '供应链',
    description: '产能、上游材料、代工、库存、交付与产业链传导。',
    keywords: ['供应链', '产能', '晶圆', '代工', '封测', '库存', '采购', '零部件', '上游', '下游', '交付', '工厂', 'supply chain', 'capacity', 'foundry', 'packaging', 'inventory', 'procurement', 'component', 'upstream', 'downstream', 'delivery', 'fab'],
  },
  {
    id: 'geopolitics',
    label: '地缘',
    description: '关税、制裁、出口管制、跨境贸易与地区冲突。',
    keywords: ['关税', '地缘', '制裁', '出口管制', '贸易战', '禁令', '跨境', '海外工厂', '欧盟', '美国商务部', '实体清单', 'tariff', 'sanction', 'export control', 'trade war', 'geopolitical', 'cross-border', 'entity list'],
  },
  {
    id: 'earnings',
    label: '财报',
    description: '营收、利润、毛利率、指引和财务表现。',
    keywords: ['财报', '业绩', '营收', '利润', '毛利率', '净利润', '指引', 'EPS', '季度报告', '业绩预告', 'earnings', 'revenue', 'profit', 'gross margin', 'guidance', 'quarterly results', 'financial results'],
  },
  {
    id: 'corporate_event',
    label: '公司事件',
    description: '并购、融资、IPO、回购、重组、合作和管理层变化。',
    keywords: ['并购', '收购', '融资', 'IPO', '上市', '回购', '裁员', '重组', '管理层', '合作', '发布会', '投资', 'acquisition', 'merger', 'funding', 'buyback', 'layoff', 'restructuring', 'partnership', 'launch', 'investment', 'appoint', 'CEO'],
  },
];

const DEFINITION_BY_ID = new Map(NEWS_RELATION_TAGS.map((item) => [item.id, item]));

export function relationTagDefinition(id: NewsRelationTag): NewsRelationDefinition {
  return DEFINITION_BY_ID.get(id) || NEWS_RELATION_TAGS[0];
}

export function detectNewsRelationTags(article: {
  title?: string;
  subtitle?: string;
  summary?: string;
  tags?: string[];
  category?: string;
}): NewsRelationTag[] {
  const text = [article.title, article.subtitle, article.summary, article.category, ...(article.tags || [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (!text.trim()) return [];
  return NEWS_RELATION_TAGS.filter((definition) =>
    definition.keywords.some((keyword) => text.includes(keyword.toLowerCase()))
  ).map((definition) => definition.id);
}

export function getArticleRelationTags(article: Pick<NewsArticle, 'relationTags' | 'title' | 'subtitle' | 'summary' | 'tags' | 'category'>): NewsRelationTag[] {
  return Array.isArray(article.relationTags) && article.relationTags.length > 0
    ? article.relationTags
    : detectNewsRelationTags(article);
}

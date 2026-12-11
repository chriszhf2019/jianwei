/**
 * 产业图谱清洗与补全：
 * - 剔除新闻媒体/编译站（IT之家、新浪、36氪等），它们不是产业节点；
 * - 从原文中补齐导演/原著作者/IP 方等关键角色；
 * - 统一 role / relationType / 三列位置（IP 源头 → 制片/工业化 → 分销/衍生）。
 *
 * 只使用原文逐字出现的实体，不根据常识补造未出现的公司或人物。
 */
import type { KnowledgeGraphNode, KnowledgeGraphRole, NewsArticle } from '../types';
import { extractRoleEntities } from './roleEntities';

export interface IndustryGraphNode extends KnowledgeGraphNode {
  role: KnowledgeGraphRole;
  relationType: NonNullable<KnowledgeGraphNode['relationType']>;
  column: 0 | 1 | 2;
}

export const INDUSTRY_COLUMNS = [
  { id: 0 as const, title: 'IP 源头与世界观', hint: '所有权 / 开发 / 原著' },
  { id: 1 as const, title: '制片、资本与工业化', hint: '立项 / 导演 / 视效' },
  { id: 2 as const, title: '全球分销与衍生变现', hint: '发行 / 平台 / 衍生' },
];

export const ROLE_META: Record<
  KnowledgeGraphRole,
  { label: string; column: 0 | 1 | 2; relationType: NonNullable<KnowledgeGraphNode['relationType']>; defaultRelation: string }
> = {
  ip_owner: {
    label: 'IP 所有权',
    column: 0,
    relationType: 'ownership',
    defaultRelation: 'IP 所有权 / 商业母体',
  },
  developer: {
    label: 'IP 开发方',
    column: 0,
    relationType: 'ownership',
    defaultRelation: '游戏开发 / IP 源头',
  },
  author: {
    label: '世界观作者',
    column: 0,
    relationType: 'ownership',
    defaultRelation: '世界观 / 原著作者',
  },
  director: {
    label: '导演',
    column: 1,
    relationType: 'adaptation',
    defaultRelation: '导演 / 重工业视效落地',
  },
  producer: {
    label: '制片/资本',
    column: 1,
    relationType: 'finance',
    defaultRelation: '制片方 / 资本承压方',
  },
  vfx: {
    label: '视效工业',
    column: 1,
    relationType: 'supply',
    defaultRelation: '视效产能 / 外包管线',
  },
  distributor: {
    label: '发行方',
    column: 2,
    relationType: 'distribution',
    defaultRelation: '全球院线 / 流媒体发行',
  },
  merchandise: {
    label: '衍生商业',
    column: 2,
    relationType: 'merchandise',
    defaultRelation: '游戏发行 / 周边与衍生变现',
  },
  platform: {
    label: '平台',
    column: 2,
    relationType: 'distribution',
    defaultRelation: '流媒体 / 平台窗口',
  },
  regulator: {
    label: '监管',
    column: 1,
    relationType: 'other',
    defaultRelation: '监管 / 政策口径',
  },
  other: {
    label: '产业关联方',
    column: 1,
    relationType: 'other',
    defaultRelation: '产业关联方',
  },
};

const ROLE_VALUES = Object.keys(ROLE_META) as KnowledgeGraphRole[];
const RELATION_VALUES = ['ownership', 'adaptation', 'supply', 'distribution', 'merchandise', 'finance', 'other'];

const MEDIA_DENY_RE =
  /IT之家|新浪|网易|腾讯新闻|腾讯科技|36氪|钛媒体|虎嗅|澎湃|界面新闻|财新|第一财经|财联社|华尔街日报|综艺|好莱坞报道者|彭博|路透|纽约时报|金融时报|新华社|人民网|央视|ithome|sina|163\.com|36kr|huxiu|thepaper|caixin|yicai|cls\.cn|wsj|variety|hollywoodreporter|bloomberg|reuters|nytimes|ft\.com|xinhuanet|people\.com\.cn|cctv/i;

const KNOWN_ENTITIES: Array<{
  pattern: RegExp;
  name: string;
  role: KnowledgeGraphRole;
  type: string;
}> = [
  { pattern: /FromSoftware|From Software|FS\s*社/i, name: 'FromSoftware', role: 'developer', type: 'company' },
  { pattern: /角川|KADOKAWA|Kadokawa/i, name: '角川集团', role: 'ip_owner', type: 'company' },
  { pattern: /万代南梦宫|Bandai\s*Namco/i, name: '万代南梦宫', role: 'merchandise', type: 'company' },
  { pattern: /A24/i, name: 'A24', role: 'producer', type: 'company' },
  { pattern: /索尼|Sony/i, name: '索尼', role: 'distributor', type: 'company' },
  { pattern: /华纳|Warner/i, name: '华纳兄弟', role: 'distributor', type: 'company' },
  { pattern: /迪士尼|Disney/i, name: '迪士尼', role: 'distributor', type: 'company' },
  { pattern: /环球影业|Universal/i, name: '环球影业', role: 'distributor', type: 'company' },
  { pattern: /Netflix|奈飞|网飞/i, name: 'Netflix', role: 'platform', type: 'company' },
  { pattern: /Apple\s*TV/i, name: 'Apple TV+', role: 'platform', type: 'company' },
  { pattern: /工业光魔|ILM|Industrial Light/i, name: '工业光魔 (ILM)', role: 'vfx', type: 'company' },
  { pattern: /维塔|W[ēe]t[āa]\s*FX|Weta/i, name: '维塔 (Wētā FX)', role: 'vfx', type: 'company' },
  { pattern: /宫崎英高|Hidetaka\s*Miyazaki/i, name: '宫崎英高', role: 'author', type: 'person' },
  {
    pattern: /乔治[·.]?\s*R[·.]?\s*R[·.]?\s*马丁|George\s+R\.?\s*R\.?\s*Martin/i,
    name: '乔治·R·R·马丁',
    role: 'author',
    type: 'person',
  },
  { pattern: /亚历克斯[·.]?\s*加兰|Alex\s+Garland/i, name: '亚历克斯·加兰', role: 'director', type: 'person' },
];

function normalizeName(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function isMediaEntity(name: string, sourceName?: string | null): boolean {
  const value = String(name || '').trim();
  if (!value) return true;
  if (sourceName && value.toLowerCase() === String(sourceName).toLowerCase()) return true;
  return MEDIA_DENY_RE.test(value);
}

function roleOfNode(node: KnowledgeGraphNode): KnowledgeGraphRole {
  if (node.role && ROLE_VALUES.includes(node.role)) return node.role;
  const known = KNOWN_ENTITIES.find((item) => item.pattern.test(node.name));
  if (known) return known.role;
  const type = String(node.type || '').toLowerCase();
  if (type === 'person') return 'other';
  if (type === 'policy') return 'regulator';
  if (type === 'market') return 'distributor';
  if (type === 'tech') return 'vfx';
  return 'producer';
}

function relationTypeOf(node: KnowledgeGraphNode, role: KnowledgeGraphRole): IndustryGraphNode['relationType'] {
  const raw = String(node.relationType || '');
  return (RELATION_VALUES.includes(raw) ? raw : ROLE_META[role].relationType) as IndustryGraphNode['relationType'];
}

function relationText(node: KnowledgeGraphNode, role: KnowledgeGraphRole): string {
  const current = String(node.relationToMain || '').trim();
  if (!current || /隐含关联/.test(current)) return ROLE_META[role].defaultRelation;
  return current;
}

/**
 * 清洗并补全产业图谱。只补原文中逐字出现的角色实体与已知公司名。
 */
export function normalizeIndustryGraph(
  nodes: KnowledgeGraphNode[] | undefined,
  article: Pick<NewsArticle, 'title' | 'summary' | 'content' | 'sourceName'> & {
    entityMentions?: NewsArticle['entityMentions'];
  }
): IndustryGraphNode[] {
  const text = `${article.title || ''}\n${article.summary || ''}\n${article.content || ''}`;
  const result: IndustryGraphNode[] = [];
  const seen = new Set<string>();

  const push = (node: KnowledgeGraphNode) => {
    const name = String(node.name || '').trim();
    if (!name || isMediaEntity(name, article.sourceName)) return;
    const key = normalizeName(name);
    if (!key || seen.has(key)) return;
    const role = roleOfNode(node);
    seen.add(key);
    result.push({
      ...node,
      name,
      role,
      relationType: relationTypeOf(node, role),
      relationToMain: relationText(node, role),
      column: ROLE_META[role].column,
    });
  };

  for (const node of Array.isArray(nodes) ? nodes : []) push(node);

  // 从原文补齐已知产业实体（只补原文出现的名字）
  for (const known of KNOWN_ENTITIES) {
    if (result.length >= 6) break;
    if (!known.pattern.test(text)) continue;
    push({
      id: `known-${normalizeName(known.name).slice(0, 12)}`,
      name: known.name,
      type: known.type,
      role: known.role,
      relationType: ROLE_META[known.role].relationType,
      relationToMain: ROLE_META[known.role].defaultRelation,
    });
  }

  // 从角色实体扫描补齐导演/原著作者
  for (const entity of extractRoleEntities(text)) {
    if (result.length >= 6) break;
    const role: KnowledgeGraphRole = /导演|director/i.test(entity.role || '')
      ? 'director'
      : /编剧|原著|作者|writer|creator/i.test(entity.role || '')
        ? 'author'
        : 'other';
    if (role === 'other') continue;
    push({
      id: `role-${normalizeName(entity.name).slice(0, 12)}`,
      name: entity.name,
      type: 'person',
      role,
      relationType: ROLE_META[role].relationType,
      relationToMain: ROLE_META[role].defaultRelation,
    });
  }

  return result
    .sort((a, b) => a.column - b.column || a.name.localeCompare(b.name, 'zh-CN'))
    .slice(0, 6);
}

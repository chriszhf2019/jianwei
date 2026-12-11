/**
 * 统一领域路由：所有分析模块共用一套领域判定，避免“电影被识别成半导体/宏观金融”。
 * 顺序即优先级：越靠前的领域越具体；宏观金融放最后，避免抢走行业新闻。
 */
export type AnalysisDomainId =
  | 'film'
  | 'semiconductor'
  | 'ev'
  | 'ai'
  | 'energy'
  | 'education'
  | 'healthcare'
  | 'retail'
  | 'internet'
  | 'finance'
  | 'generic';

export const ANALYSIS_DOMAIN_LABELS: Record<AnalysisDomainId, string> = {
  film: '影视文娱 / IP',
  semiconductor: '半导体',
  ev: '新能源 / 汽车',
  ai: 'AI / 软件',
  energy: '能源 / 电力',
  education: '教育 / 人才培养',
  healthcare: '医疗 / 生命科学',
  retail: '消费 / 零售',
  internet: '互联网平台',
  finance: '宏观金融 / 债券',
  generic: '通用事件',
};

const DOMAIN_PATTERNS: Array<{ id: AnalysisDomainId; pattern: RegExp }> = [
  {
    id: 'film',
    pattern: /电影|影片|票房|游戏改编|影视|导演|制片|上映|首周末|烂番茄|流媒体|宣发|视效|VFX|剧集|IP\s*工业化/i,
  },
  { id: 'semiconductor', pattern: /芯片|半导体|晶圆|光刻|封装|HBM|良率|制程|代工/i },
  { id: 'ev', pattern: /新能源|电动车|汽车|电池|充电|车企|锂|固态/i },
  { id: 'ai', pattern: /AI|人工智能|大模型|智能体|Agent|算法|SaaS|软件|开源/i },
  { id: 'energy', pattern: /电力|电网|绿电|光伏|风电|能源|储能|液冷|数据中心/i },
  { id: 'education', pattern: /教育|高校|大学|招生|就业率|职业培训|产教融合|EdTech/i },
  { id: 'healthcare', pattern: /医药|医疗|临床|审批|医保|疫苗|生物|器械/i },
  { id: 'retail', pattern: /消费|零售|门店|同店|客单价|库存|品牌|电商/i },
  { id: 'internet', pattern: /平台|外卖|抖音|微信|拼多多|京东|腾讯|阿里|直播|种草/i },
  // 金融放最后：只有确实讨论利率/汇率/债券时才命中。
  { id: 'finance', pattern: /央行|美联储|利率|降息|加息|汇率|国债|债券|通胀|流动性|SOFR|利差|信用/i },
];

export interface DomainDetectable {
  title?: string;
  summary?: string;
  content?: string;
  category?: string;
  tags?: string[];
}

/** 按标题/摘要/正文/标签判定领域；内容优先，分类只做兜底。 */
export function detectAnalysisDomain(article: DomainDetectable): AnalysisDomainId {
  const text = [
    article.title || '',
    article.summary || '',
    article.content || '',
    (article.tags || []).join(' '),
  ].join(' ');

  for (const { id, pattern } of DOMAIN_PATTERNS) {
    if (pattern.test(text)) return id;
  }

  const category = String(article.category || '').trim();
  if (/教育/.test(category)) return 'education';
  if (/医疗|医药/.test(category)) return 'healthcare';
  if (/金融|财经|宏观/.test(category)) return 'finance';
  if (/汽车|新能源/.test(category)) return 'ev';
  if (/半导体|芯片/.test(category)) return 'semiconductor';
  if (/科技|互联网|IT/i.test(category)) return 'ai';
  return 'generic';
}

import type { NewsRelationTag } from '../utils/newsRelations';

export type SourceDomain = 'AI' | 'IT' | '科技' | '财经' | '教育';
export type SourceAuthority =
  | 'official'
  | 'primary_research'
  | 'company'
  | 'institution'
  | 'specialist'
  | 'professional';

export interface SourceCatalogItem {
  id: string;
  name: string;
  url: string;
  domain: SourceDomain;
  authority: SourceAuthority;
  authorityLabel: string;
  defaultEnabled: boolean;
  description: string;
  relationTags: NewsRelationTag[];
  /** 当 RSS 主机名和文章域名不一致时，允许的公开文章域名。 */
  acceptedDomains?: string[];
}

export const SOURCE_CATALOG_VERSION = 3;

/**
 * 权威不等于“永不犯错”。这里只记录来源类型和编辑判断：
 * 官方/主研究优先，专业媒体用于补充解释与行业信号，所有条目仍须交叉核验。
 */
export const SOURCE_CATALOG: SourceCatalogItem[] = [
  {
    id: 'openai-news',
    name: 'OpenAI News',
    url: 'https://openai.com/news/rss.xml',
    domain: 'AI',
    authority: 'company',
    authorityLabel: '公司一手',
    defaultEnabled: true,
    description: 'OpenAI 官方模型、产品、安全与公司进展，属于公司一手披露。',
    relationTags: ['corporate_event', 'regulation'],
  },
  {
    id: 'arxiv-ai',
    name: 'arXiv cs.AI',
    url: 'https://export.arxiv.org/api/query?search_query=cat:cs.AI&sortBy=submittedDate&sortOrder=descending&max_results=30',
    domain: 'AI',
    authority: 'primary_research',
    authorityLabel: '主研究 · 预印本',
    defaultEnabled: true,
    description: 'AI 论文预印本，适合发现方法与技术方向；未经同行评审，不能当作已验证事实。',
    relationTags: [],
  },
  {
    id: 'mit-tech-review-ai',
    name: 'MIT Technology Review · AI',
    url: 'https://www.technologyreview.com/topic/artificial-intelligence/feed/',
    domain: 'AI',
    authority: 'specialist',
    authorityLabel: '专业媒体',
    defaultEnabled: true,
    description: 'MIT 科技评论 AI 专题，擅长技术趋势、产业影响与研究解释。',
    relationTags: ['policy', 'corporate_event'],
  },
  {
    id: 'mit-news-ai',
    name: 'MIT News · Artificial Intelligence',
    url: 'https://news.mit.edu/rss/topic/artificial-intelligence2',
    domain: 'AI',
    authority: 'institution',
    authorityLabel: '大学机构',
    defaultEnabled: true,
    description: 'MIT 官方 AI 研究、实验室成果和学术活动。',
    relationTags: [],
  },
  {
    id: 'github-blog',
    name: 'GitHub Blog',
    url: 'https://github.blog/feed/',
    domain: 'IT',
    authority: 'company',
    authorityLabel: '公司一手',
    defaultEnabled: true,
    description: 'GitHub 官方开发者生态、Copilot、开源与软件工程动态。',
    relationTags: ['corporate_event'],
  },
  {
    id: 'cloudflare-blog',
    name: 'Cloudflare Blog',
    url: 'https://blog.cloudflare.com/rss/',
    domain: 'IT',
    authority: 'company',
    authorityLabel: '公司一手',
    defaultEnabled: true,
    description: 'Cloudflare 官方网络、安全、基础设施和工程实践。',
    relationTags: ['regulation', 'corporate_event'],
  },
  {
    id: 'ithome',
    name: 'IT之家',
    url: 'https://www.ithome.com/rss/',
    domain: 'IT',
    authority: 'professional',
    authorityLabel: '专业媒体 B',
    defaultEnabled: true,
    description: '中文科技与 IT 快讯，更新快，适合补充产品、硬件和平台动态。',
    relationTags: ['corporate_event', 'supply_chain'],
  },
  {
    id: 'geekpark',
    name: '极客公园',
    url: 'https://www.geekpark.net/rss',
    domain: 'IT',
    authority: 'professional',
    authorityLabel: '专业媒体 B',
    defaultEnabled: false,
    description: '中文科技产品、AI 应用与互联网商业报道。',
    relationTags: ['corporate_event'],
  },
  {
    id: 'tmtpost',
    name: '钛媒体',
    url: 'https://www.tmtpost.com/rss',
    domain: '科技',
    authority: 'professional',
    authorityLabel: '专业媒体 B',
    defaultEnabled: false,
    description: '中文科技、产业与创投分析，观点性较强，建议与其他来源交叉使用。',
    relationTags: ['corporate_event', 'earnings'],
  },
  {
    id: 'ieee-spectrum',
    name: 'IEEE Spectrum',
    url: 'https://spectrum.ieee.org/rss/fulltext',
    domain: '科技',
    authority: 'specialist',
    authorityLabel: '工程专业',
    defaultEnabled: true,
    description: 'IEEE 工程与硬科技报道，覆盖半导体、机器人、能源和量子。',
    relationTags: ['supply_chain'],
  },
  {
    id: 'semiengineering',
    name: 'Semiconductor Engineering',
    url: 'https://semiengineering.com/feed/',
    domain: '科技',
    authority: 'specialist',
    authorityLabel: '半导体专业',
    defaultEnabled: true,
    description: '半导体制造、先进封装、良率、设备与供应链专业报道。',
    relationTags: ['supply_chain', 'earnings'],
  },
  {
    id: 'nature-electronics',
    name: 'Nature Electronics',
    url: 'https://www.nature.com/natelectron.rss',
    domain: '科技',
    authority: 'primary_research',
    authorityLabel: '同行评审',
    defaultEnabled: false,
    description: 'Nature Electronics 同行评审论文与工程研究。',
    relationTags: [],
  },
  {
    id: 'federal-reserve-press',
    name: 'Federal Reserve · Press Releases',
    url: 'https://www.federalreserve.gov/feeds/press_all.xml',
    domain: '财经',
    authority: 'official',
    authorityLabel: '官方一手',
    defaultEnabled: true,
    description: '美联储官方新闻稿、监管政策、利率与金融稳定信息。',
    relationTags: ['policy', 'regulation'],
  },
  {
    id: 'sec-press',
    name: 'SEC · Press Releases',
    url: 'https://www.sec.gov/news/pressreleases.rss',
    domain: '财经',
    authority: 'official',
    authorityLabel: '官方一手',
    defaultEnabled: true,
    description: '美国证监会官方执法、监管规则和市场公告。',
    relationTags: ['regulation', 'corporate_event'],
  },
  {
    id: 'wsj-markets',
    name: 'WSJ · Markets',
    url: 'https://feeds.a.dj.com/rss/RSSMarketsMain.xml',
    domain: '财经',
    authority: 'specialist',
    authorityLabel: '财经专业',
    defaultEnabled: true,
    description: '华尔街日报市场频道，适合跟踪资本市场和宏观风险。',
    relationTags: ['earnings', 'geopolitics'],
    acceptedDomains: ['wsj.com', 'dowjones.com'],
  },
  {
    id: 'marketwatch-top',
    name: 'MarketWatch · Top Stories',
    url: 'https://feeds.marketwatch.com/marketwatch/topstories/',
    domain: '财经',
    authority: 'professional',
    authorityLabel: '财经媒体 B',
    defaultEnabled: false,
    description: '市场快讯与公司动态，适合补充市场情绪和事件线索。',
    relationTags: ['earnings', 'corporate_event', 'policy'],
  },
  {
    id: 'edsurge',
    name: 'EdSurge',
    url: 'https://www.edsurge.com/articles_rss',
    domain: '教育',
    authority: 'specialist',
    authorityLabel: '教育科技专业',
    defaultEnabled: false,
    description: '教育科技、数字学习、高校创新与教学实践。',
    relationTags: ['policy', 'corporate_event'],
  },
  {
    id: 'inside-higher-ed',
    name: 'Inside Higher Ed',
    url: 'https://www.insidehighered.com/rss.xml',
    domain: '教育',
    authority: 'specialist',
    authorityLabel: '高等教育专业',
    defaultEnabled: true,
    description: '高等教育政策、大学治理、科研与人才培养。',
    relationTags: ['policy', 'regulation'],
  },
  {
    id: 'sciencedaily-education',
    name: 'ScienceDaily · Education & Learning',
    url: 'https://rss.sciencedaily.com/education_learning.xml',
    domain: '教育',
    authority: 'institution',
    authorityLabel: '研究聚合',
    defaultEnabled: false,
    description: '学习科学、认知研究与教育相关科研新闻聚合。',
    relationTags: [],
  },
  {
    id: 'mit-news-education',
    name: 'MIT News · Education',
    url: 'https://news.mit.edu/rss/topic/education',
    domain: '教育',
    authority: 'institution',
    authorityLabel: '大学机构',
    defaultEnabled: true,
    description: 'MIT 官方教育、教学创新、学生培养与科研训练。',
    relationTags: ['policy'],
  },
  {
    id: 'whitehouse-actions',
    name: 'White House · Presidential Actions',
    url: 'https://www.whitehouse.gov/presidential-actions/feed/',
    domain: '财经',
    authority: 'official',
    authorityLabel: '政府一手',
    defaultEnabled: true,
    description: '美国白宫行政令、公告与总统行动原文，属于政府一手披露，用于政策与地缘判断。',
    relationTags: ['policy', 'regulation', 'geopolitics'],
  },
  {
    id: 'federal-register-rules',
    name: 'Federal Register · Rules',
    url: 'https://www.federalregister.gov/api/v1/documents.rss?conditions%5Btype%5D%5B%5D=RULE&per_page=20',
    domain: '财经',
    authority: 'official',
    authorityLabel: '政府一手',
    defaultEnabled: true,
    description: '美国联邦公报的最终规则与生效文件，是监管变化的原始文本。',
    relationTags: ['regulation', 'policy'],
  },
  {
    id: 'gov-uk-news',
    name: 'GOV.UK · News & Communications',
    url: 'https://www.gov.uk/search/news-and-communications.atom',
    domain: '财经',
    authority: 'official',
    authorityLabel: '政府一手',
    defaultEnabled: true,
    description: '英国政府各部门新闻与公告聚合（Atom），覆盖政策、监管与产业支持。',
    relationTags: ['policy', 'regulation'],
  },
  {
    id: 'ec-europa-press',
    name: 'European Commission · Press Corner',
    url: 'https://ec.europa.eu/commission/presscorner/api/rss?language=en',
    domain: '财经',
    authority: 'official',
    authorityLabel: '政府一手',
    defaultEnabled: true,
    description: '欧盟委员会新闻稿，覆盖竞争、数字监管、贸易与产业政策。',
    relationTags: ['policy', 'regulation', 'geopolitics'],
  },
  {
    id: 'ecb-press',
    name: 'European Central Bank · Press',
    url: 'https://www.ecb.europa.eu/rss/press.html',
    domain: '财经',
    authority: 'official',
    authorityLabel: '央行一手',
    defaultEnabled: true,
    description: '欧洲央行新闻稿、讲话与新闻发布会，货币政策的一手信号。',
    relationTags: ['policy'],
  },
  {
    id: 'techmeme',
    name: 'Techmeme',
    url: 'https://www.techmeme.com/feed.xml',
    domain: '科技',
    authority: 'specialist',
    authorityLabel: '科技聚合',
    defaultEnabled: false,
    description: '科技新闻聚合与讨论线索，用于发现事件扩散路径；聚合内容不当作独立证据。',
    relationTags: ['corporate_event'],
  },
  {
    id: 'hn-frontpage',
    name: 'Hacker News · Front Page',
    url: 'https://hnrss.org/frontpage',
    domain: '科技',
    authority: 'specialist',
    authorityLabel: '技术社区',
    defaultEnabled: false,
    description: '技术社区当日热点，属于开放网络信号，反映开发者关注点而非已证实事实。',
    relationTags: [],
  },
  {
    id: 'lobsters',
    name: 'Lobsters',
    url: 'https://lobste.rs/rss',
    domain: '科技',
    authority: 'specialist',
    authorityLabel: '技术社区',
    defaultEnabled: false,
    description: '偏工程与计算机科学的社区聚合，用于发现早期技术信号。',
    relationTags: [],
  },
  {
    id: 'producthunt',
    name: 'Product Hunt · Today',
    url: 'https://www.producthunt.com/feed',
    domain: '科技',
    authority: 'specialist',
    authorityLabel: '产品社区',
    defaultEnabled: false,
    description: '新产品发布与早期产品信号，适合观察工具类创业动向。',
    relationTags: ['corporate_event'],
  },
];

/**
 * 信源注册元数据（3.0 P1）：六层信源体系里的位置、国家/地区、语言与内容类型。
 * 与 SOURCE_CATALOG 分开维护：目录负责"怎么采"（URL/域名/关系标签），
 * 元数据负责"它属于哪一层、代表谁"，避免改动采集代码。
 *
 * 六层：1 国际通讯社/媒体，2 区域权威媒体，3 政府与监管，4 行业与研究，
 * 5 企业与商业一手，6 开放网络与新兴信号。
 */
export interface SourceRegistryMeta {
  layer: 1 | 2 | 3 | 4 | 5 | 6;
  country: string;
  region: string;
  language: string;
  sourceType: 'wire' | 'media' | 'official' | 'research' | 'company' | 'community' | 'data' | 'aggregator';
  /** 独立来源组：同一通讯社/同一公司的稿件视为同源，不重复计证据。 */
  independenceGroup?: string;
}

export const SOURCE_REGISTRY_META: Record<string, SourceRegistryMeta> = {
  'openai-news': { layer: 5, country: '美国', region: '北美', language: 'en', sourceType: 'company' },
  'arxiv-ai': { layer: 4, country: '美国', region: '北美', language: 'en', sourceType: 'research' },
  'mit-tech-review-ai': { layer: 1, country: '美国', region: '北美', language: 'en', sourceType: 'media' },
  'mit-news-ai': { layer: 4, country: '美国', region: '北美', language: 'en', sourceType: 'research' },
  'github-blog': { layer: 5, country: '美国', region: '北美', language: 'en', sourceType: 'company' },
  'cloudflare-blog': { layer: 5, country: '美国', region: '北美', language: 'en', sourceType: 'company' },
  ithome: { layer: 2, country: '中国', region: '东亚', language: 'zh', sourceType: 'media' },
  geekpark: { layer: 2, country: '中国', region: '东亚', language: 'zh', sourceType: 'media' },
  tmtpost: { layer: 2, country: '中国', region: '东亚', language: 'zh', sourceType: 'media' },
  'ieee-spectrum': { layer: 4, country: '美国', region: '北美', language: 'en', sourceType: 'research' },
  semiengineering: { layer: 4, country: '美国', region: '北美', language: 'en', sourceType: 'research' },
  'nature-electronics': { layer: 4, country: '英国', region: '欧洲', language: 'en', sourceType: 'research' },
  'federal-reserve-press': { layer: 3, country: '美国', region: '北美', language: 'en', sourceType: 'official' },
  'sec-press': { layer: 3, country: '美国', region: '北美', language: 'en', sourceType: 'official' },
  'wsj-markets': { layer: 1, country: '美国', region: '北美', language: 'en', sourceType: 'media' },
  'marketwatch-top': { layer: 1, country: '美国', region: '北美', language: 'en', sourceType: 'media' },
  edsurge: { layer: 2, country: '美国', region: '北美', language: 'en', sourceType: 'media' },
  'inside-higher-ed': { layer: 2, country: '美国', region: '北美', language: 'en', sourceType: 'media' },
  'sciencedaily-education': { layer: 4, country: '美国', region: '北美', language: 'en', sourceType: 'research' },
  'mit-news-education': { layer: 4, country: '美国', region: '北美', language: 'en', sourceType: 'research' },
  'whitehouse-actions': { layer: 3, country: '美国', region: '北美', language: 'en', sourceType: 'official' },
  'federal-register-rules': { layer: 3, country: '美国', region: '北美', language: 'en', sourceType: 'official' },
  'gov-uk-news': { layer: 3, country: '英国', region: '欧洲', language: 'en', sourceType: 'official' },
  'ec-europa-press': { layer: 3, country: '比利时', region: '欧洲', language: 'en', sourceType: 'official' },
  'ecb-press': { layer: 3, country: '德国', region: '欧洲', language: 'en', sourceType: 'official' },
  techmeme: { layer: 6, country: '美国', region: '北美', language: 'en', sourceType: 'aggregator' },
  'hn-frontpage': { layer: 6, country: '美国', region: '北美', language: 'en', sourceType: 'community' },
  lobsters: { layer: 6, country: '', region: '', language: 'en', sourceType: 'community' },
  producthunt: { layer: 6, country: '美国', region: '北美', language: 'en', sourceType: 'community' },
};

/** 目录里没有元数据的来源，按权威类型给一个保守的层与类型（不伪造国家/语言）。 */
export function fallbackRegistryMeta(
  authority: SourceCatalogItem['authority'],
): Pick<SourceRegistryMeta, 'layer' | 'sourceType'> {
  switch (authority) {
    case 'official':
      return { layer: 3, sourceType: 'official' };
    case 'primary_research':
    case 'institution':
      return { layer: 4, sourceType: 'research' };
    case 'company':
      return { layer: 5, sourceType: 'company' };
    case 'specialist':
      return { layer: 1, sourceType: 'media' };
    default:
      return { layer: 2, sourceType: 'media' };
  }
}

export const DEFAULT_NEWS_FEED_URLS = SOURCE_CATALOG
  .filter((source) => source.defaultEnabled)
  .map((source) => source.url);

export const LEGACY_DEFAULT_NEWS_FEED_URLS = [
  'https://36kr.com/feed',
  'https://www.solidot.org/index.rss',
  'https://sspai.com/feed',
  'https://www.ftchinese.com/rss/feed',
  'https://rss.sciencedaily.com/education_learning.xml',
  'https://rss.arxiv.org/rss/cs.AI',
];

/**
 * 域名 → 目录条目（含 acceptedDomains）。
 *
 * 存在的意义：判断一条说法是"当事方/原始文件自己发布"还是"媒体转述"。
 * 这两类在证据上不该用同一把尺——SEC 公告、arXiv 论文、公司新闻稿不需要
 * "第二家来源"，因为它就是出处；而一家科技媒体报道同一件事，第二家是必需的。
 * 此前站内只有 fallbackRegistryMeta（按 authority 给层与类型），没有按域名反查的入口，
 * 所以这条判断在前端界面上无处可取。
 */
export function catalogItemForDomain(domain: string): SourceCatalogItem | null {
  const needle = String(domain || '').trim().toLowerCase().replace(/^www\./, '');
  if (!needle) return null;
  for (const item of SOURCE_CATALOG) {
    const hosts = [
      (() => {
        try {
          return new URL(item.url).hostname.replace(/^www\./, '');
        } catch {
          return '';
        }
      })(),
      ...(item.acceptedDomains || []).map((d) => String(d).toLowerCase().replace(/^www\./, '')),
    ];
    if (
      hosts.some(
        (host) =>
          host &&
          (host === needle ||
            needle.endsWith(`.${host}`) ||
            // 目录里登记的是子域、文章只留了主域（arxiv.org ↔ export.arxiv.org）时也要认得；
            // 限定主域长度，避免把 com/org 这类后缀当域名匹配上。
            (needle.includes('.') && needle.length >= 6 && host.endsWith(`.${needle}`)))
      )
    )
      return item;
  }
  return null;
}

/**
 * 当事方 / 原始出处的权威类型。
 *
 * 这里刻意用目录的 `authority` 而不是 SOURCE_REGISTRY_META 的 `sourceType`：
 * 后者的 research/company 是**权威层级**分类（半导体工程、IEEE Spectrum 这类行业专业媒体
 * 在登记表里也标 research），拿来判"是不是当事方"会把专业媒体当成一手来源。
 * authority 只说发布方是谁：官方、公司自己、论文原文、机构自己发布 —— 这四类不存在转述链。
 */
export const PRIMARY_AUTHORITIES = ['official', 'company', 'primary_research', 'institution'] as const;

/**
 * 一篇文章（或一个来源名/链接）是不是"发布方就是当事方/原始文件"。
 * 命中时返回目录里的中文权威标签（官方一手 / 公司一手 / 主研究 · 预印本 …），
 * 供界面直接说明"为什么这一层不需要第二家"。
 */
export function primaryPublisherOf(input: {
  sourceName?: string | null;
  sourceUrl?: string | null;
}): { primary: boolean; authorityLabel: string; sourceType: string } {
  const raw = [
    (() => {
      try {
        return new URL(String(input.sourceUrl || '')).hostname;
      } catch {
        return '';
      }
    })(),
    String(input.sourceName || '').replace(/^domain:/, '').trim(),
  ].filter(Boolean);
  for (const host of raw) {
    const item = catalogItemForDomain(host);
    if (!item) continue;
    return {
      primary: (PRIMARY_AUTHORITIES as readonly string[]).includes(item.authority),
      authorityLabel: item.authorityLabel,
      sourceType: item.authority,
    };
  }
  return { primary: false, authorityLabel: '', sourceType: '' };
}

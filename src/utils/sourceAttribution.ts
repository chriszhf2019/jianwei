/**
 * 来源归属：
 *
 * 1）正文引述溯源（extractAttributionSources）——正文里出现的「据《华尔街日报》报道」
 *    等引述必须计入信源矩阵，否则信源矩阵会漏掉真正的信息源头。
 * 2）三层来源分层（describeSourceChain，3.0.1）——把「报道媒体 / 标题引用 / 原始发布主体」
 *    分开，引用来源不计为独立报道来源，未核验时如实标注。
 */
import type { SourceItem } from './sourceConsensus';
import { mediaProfile } from './mediaAuthority';

/** 可识别的引述媒体清单（含别名、分级与角色） */
export const ATTRIBUTION_MEDIA: ReadonlyArray<{
  name: string;
  aliases: string[];
  tier: string;
  role: string;
}> = [
  { name: '华尔街日报', aliases: ['华尔街日报', 'The Wall Street Journal', 'Wall Street Journal', 'WSJ'], tier: 'Tier 1 顶级权威', role: '一手调查报道' },
  { name: '综艺', aliases: ['《综艺》', '综艺杂志', 'Variety'], tier: 'Tier 1 顶级权威', role: '行业权威参照' },
  { name: '好莱坞报道者', aliases: ['好莱坞报道者', 'Hollywood Reporter', 'The Hollywood Reporter'], tier: 'Tier 1 顶级权威', role: '行业权威参照' },
  { name: '彭博', aliases: ['彭博', 'Bloomberg'], tier: 'Tier 1 顶级权威', role: '财经通讯社' },
  { name: '路透', aliases: ['路透社', '路透', 'Reuters'], tier: 'Tier 1 顶级权威', role: '通讯社' },
  { name: '纽约时报', aliases: ['纽约时报', 'The New York Times', 'New York Times'], tier: 'Tier 1 顶级权威', role: '主流媒体' },
  { name: '金融时报', aliases: ['金融时报', 'Financial Times'], tier: 'Tier 1 顶级权威', role: '财经媒体' },
  { name: '美联社', aliases: ['美联社', 'Associated Press', 'AP News'], tier: 'Tier 1 顶级权威', role: '通讯社' },
  { name: '新华社', aliases: ['新华社', '新华网', 'Xinhua'], tier: 'Tier 1 顶级权威', role: '官方通讯社' },
  { name: '人民网', aliases: ['人民网', '人民日报'], tier: 'Tier 1 顶级权威', role: '官方媒体' },
  { name: '央视', aliases: ['央视', '中央电视台', 'CCTV'], tier: 'Tier 1 顶级权威', role: '官方媒体' },
  { name: '财新', aliases: ['财新', 'Caixin'], tier: 'Tier 2 主流媒体', role: '财经深度' },
  { name: '第一财经', aliases: ['第一财经', 'Yicai'], tier: 'Tier 2 主流媒体', role: '财经媒体' },
  { name: '财联社', aliases: ['财联社', 'CLS'], tier: 'Tier 2 主流媒体', role: '财经快讯' },
  { name: '澎湃新闻', aliases: ['澎湃新闻', '澎湃'], tier: 'Tier 2 主流媒体', role: '主流新媒体' },
  { name: '界面新闻', aliases: ['界面新闻'], tier: 'Tier 2 主流媒体', role: '商业媒体' },
  { name: '36氪', aliases: ['36氪', '36Kr'], tier: 'Tier 2 主流媒体', role: '科技创投' },
  { name: 'IT之家', aliases: ['IT之家', 'ithome'], tier: 'Tier 2 主流媒体', role: '科技快讯 / 编译扩散' },
  { name: '钛媒体', aliases: ['钛媒体', 'TMTPost'], tier: 'Tier 2 主流媒体', role: '财经科技' },
  { name: '虎嗅', aliases: ['虎嗅', 'Huxiu'], tier: 'Tier 3 行业/自媒体', role: '科技评论' },
  { name: '新浪科技', aliases: ['新浪科技', '新浪'], tier: 'Tier 2 主流媒体', role: '门户科技' },
  { name: '网易科技', aliases: ['网易科技', '网易'], tier: 'Tier 2 主流媒体', role: '门户科技' },
  { name: '腾讯新闻', aliases: ['腾讯新闻', '腾讯科技'], tier: 'Tier 2 主流媒体', role: '门户科技' },
];

/**
 * 被引用媒体的注册域名（3.0.14）：独立来源计数要把「据路透社报道」这类
 * 转述归到原始媒体名下，而不是转述方自己的域名。
 * 只登记能明确确认的媒体—域名对应；没有登记的不猜。
 */
const ATTRIBUTION_MEDIA_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  华尔街日报: ['wsj.com'],
  综艺: ['variety.com'],
  好莱坞报道者: ['hollywoodreporter.com'],
  彭博: ['bloomberg.com'],
  路透: ['reuters.com'],
  纽约时报: ['nytimes.com'],
  金融时报: ['ft.com'],
  美联社: ['apnews.com', 'ap.org'],
  新华社: ['news.cn', 'xinhuanet.com'],
  人民网: ['people.com.cn'],
  央视: ['cctv.com', 'cctv.cn'],
  财新: ['caixin.com'],
  第一财经: ['yicai.com'],
  财联社: ['cls.cn'],
  澎湃新闻: ['thepaper.cn'],
  界面新闻: ['jiemian.com'],
  '36氪': ['36kr.com'],
  'IT之家': ['ithome.com'],
  钛媒体: ['tmtpost.com'],
  虎嗅: ['huxiu.com'],
  新浪科技: ['tech.sina.com.cn', 'sina.com.cn'],
  网易科技: ['tech.163.com', '163.com'],
  腾讯新闻: ['qq.com'],
};

/** 把「路透社」「Reuters」等被引用媒体名解析为注册域名；无法确认时返回空串。 */
export function attributionMediaDomain(name: string): string {
  const text = String(name || '').trim();
  if (!text) return '';
  const entry = ATTRIBUTION_MEDIA.find((item) => item.name === text || item.aliases.includes(text));
  if (!entry) return '';
  return ATTRIBUTION_MEDIA_DOMAINS[entry.name]?.[0] || '';
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesAlias(text: string, alias: string): boolean {
  if (/[一-龥]/.test(alias)) return text.includes(alias);
  if (/[A-Za-z]/.test(alias)) return new RegExp(`\\b${escapeRegExp(alias)}\\b`).test(text);
  return text.includes(alias);
}

function excerptAround(text: string, alias: string): string {
  const index = text.indexOf(alias);
  if (index < 0) return '';
  const start = Math.max(0, index - 60);
  const end = Math.min(text.length, index + alias.length + 90);
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

/**
 * 从正文/标题里抽取「被引述的来源」，交给信源矩阵合并。
 * 只证明「文中引用了这家媒体」，不代表平台已核实该引述内容。
 */
export function extractAttributionSources(text: string | null | undefined): SourceItem[] {
  const source = String(text || '');
  if (!source.trim()) return [];
  const output: SourceItem[] = [];
  const seen = new Set<string>();
  for (const media of ATTRIBUTION_MEDIA) {
    const alias = media.aliases.find((item) => matchesAlias(source, item));
    if (!alias) continue;
    const key = media.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    output.push({
      sourceName: media.name,
      tier: media.tier,
      stance: '中性',
      verified: false,
      excerpt: excerptAround(source, alias),
      role: media.role,
      isAttribution: true,
    });
  }
  return output.slice(0, 8);
}

/* ------------------------------------------------------------------ */
/* 三层来源分层（3.0.1 P0）                                            */
/* ------------------------------------------------------------------ */

export interface SourceAttribution {
  /** 报道媒体（本条内容实际发布方），未标明时为空串 */
  reportSource: string;
  /** 报道原文链接 */
  reportUrl?: string;
  /** 标题中引用的机构/媒体；没有则为空串 */
  citedSource: string;
  /** 引用类型：媒体转述 / 机构消息 / 匿名消息 */
  citedKind: 'media' | 'institution' | 'anonymous' | null;
  /** 可确定的原始发布主体；无法确定时为空串 */
  originalIssuer: string;
  /** 是否仍需核验原始发布主体与原始链接 */
  needsOriginalVerification: boolean;
  /** 可直接展示的一句话说明 */
  chainText: string;
}

const KNOWN_MEDIA = Array.from(
  new Set([
    ...ATTRIBUTION_MEDIA.map((item) => item.name),
    ...ATTRIBUTION_MEDIA.flatMap((item) => item.aliases.filter((alias) => /^[一-龥]+$/.test(alias))),
    '央视新闻',
    '央视财经',
    '中国新闻网',
    '中新社',
    '上海证券报',
    '中国证券报',
    '证券时报',
    '每日经济新闻',
    '经济观察报',
    '21世纪经济报道',
    '观察者网',
    '环球时报',
    '参考消息',
    '新浪财经',
    '凤凰网',
    '日经新闻',
    '共同社',
    '朝日新闻',
  ])
).sort((left, right) => right.length - left.length);

const ESCAPED_MEDIA = KNOWN_MEDIA.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

/** 「央视新闻：xxx」「【新华社】xxx」 */
const CITED_MEDIA_PREFIX = new RegExp(`^[【\\[]?(${ESCAPED_MEDIA.join('|')})[】\\]]?\\s*[：:|｜]\\s*`);
/** 「据路透社报道」「据界面新闻消息」 */
const CITED_BY = /^据\s*([^\s，。,.]{2,16}?)\s*(报道|消息|获悉|透露|称)/;
/** 「接近监管人士称」「知情人士透露」 */
const ANONYMOUS = /^(知情人士|接近[^，。]{0,8}人士|业内人士|相关人士|消息人士)[称透露表示，,：:]/;

export function normalizeReportSource(sourceName?: string | null): string {
  return String(sourceName || '')
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '')
    .trim();
}

export function describeSourceChain(
  title: string | undefined,
  sourceName?: string | null,
  sourceUrl?: string | null
): SourceAttribution {
  const rawSource = normalizeReportSource(sourceName);
  const reportSource = mediaProfile(sourceName || undefined, sourceUrl || undefined)?.displayName || rawSource;
  const text = String(title || '').trim();
  let citedSource = '';
  let citedKind: SourceAttribution['citedKind'] = null;

  const mediaMatch = text.match(CITED_MEDIA_PREFIX);
  if (mediaMatch) {
    citedSource = mediaMatch[1];
    citedKind = 'media';
  } else {
    const byMatch = text.match(CITED_BY);
    if (byMatch) {
      citedSource = byMatch[1];
      citedKind = 'media';
    } else {
      const anonMatch = text.match(ANONYMOUS);
      if (anonMatch) {
        citedSource = anonMatch[1];
        citedKind = 'anonymous';
      }
    }
  }

  // 引用来源与报道媒体同名时，不重复计为一层引用。
  const sameAsReport = Boolean(
    citedSource && reportSource && (reportSource.includes(citedSource) || citedSource.includes(reportSource))
  );
  if (sameAsReport) {
    citedSource = '';
    citedKind = null;
  }

  // 标题层面无法证明被引用方就是原始发布者，因此一律要求核验，不臆断。
  const originalIssuer = '';
  const needsOriginalVerification = Boolean(citedSource);

  let chainText = '';
  if (!reportSource && !citedSource) {
    chainText = '报道媒体未标明，原文链接缺失时按未核验处理。';
  } else if (!citedSource) {
    chainText = reportSource ? `本条报道来自 ${reportSource}。` : '';
  } else {
    const kindText = citedKind === 'anonymous' ? '转述匿名消息' : `引用「${citedSource}」`;
    chainText = `本条报道来自 ${reportSource || '未标明媒体'}，标题${kindText}；原始发布主体与原始链接待核验，引用方不计为独立报道来源。`;
  }

  return {
    reportSource,
    reportUrl: sourceUrl || undefined,
    citedSource,
    citedKind,
    originalIssuer,
    needsOriginalVerification,
    chainText,
  };
}

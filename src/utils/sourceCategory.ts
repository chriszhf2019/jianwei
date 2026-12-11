import { mediaKey, mediaProfile } from './mediaAuthority';

/**
 * 信源七类分级（3.0 增量 · 信源治理）。
 *
 * 只做确定性归类：按域名与已登记媒体档案判定，不调用模型、不猜。
 * 未命中任何规则的来源归为「专业媒体」——它是默认类，不代表权威背书。
 */
export type SourceCategory =
  | 'regulator'
  | 'exchange'
  | 'company_filing'
  | 'wire'
  | 'professional_media'
  | 'industry_research'
  | 'social';

export const SOURCE_CATEGORY_LABELS: Record<SourceCategory, string> = {
  regulator: '政府监管机构',
  exchange: '交易所',
  company_filing: '企业公告',
  wire: '国际通讯社',
  professional_media: '专业媒体',
  industry_research: '行业研究',
  social: '社交媒体',
};

const REGULATOR = [
  /(^|\.)gov\.cn$/,
  /(^|\.)gov$/,
  /(^|\.)gov\.uk$/,
  /(^|\.)sec\.gov$/,
  /(^|\.)federalreserve\.gov$/,
  /(^|\.)ecb\.europa\.eu$/,
  /(^|\.)europa\.eu$/,
  /(^|\.)imf\.org$/,
  /(^|\.)worldbank\.org$/,
  /(^|\.)oecd\.org$/,
  /(^|\.)bis\.org$/,
  /(^|\.)wto\.org$/,
  /(^|\.)un\.org$/,
  /(^|\.)who\.int$/,
  /(^|\.)iaea\.org$/,
  /(^|\.)csrc\.gov\.cn$/,
  /(^|\.)pbc\.gov\.cn$/,
  /(^|\.)stats\.gov\.cn$/,
  /(^|\.)ndrc\.gov\.cn$/,
  /(^|\.)miit\.gov\.cn$/,
  /(^|\.)mof\.gov\.cn$/,
  /(^|\.)nea\.gov\.cn$/,
  /(^|\.)samr\.gov\.cn$/,
  /(^|\.)hkma\.gov\.hk$/,
];

const EXCHANGE = [
  /(^|\.)sse\.com\.cn$/,
  /(^|\.)szse\.cn$/,
  /(^|\.)bse\.cn$/,
  /(^|\.)hkex\.com\.hk$/,
  /(^|\.)hkexnews\.hk$/,
  /(^|\.)cninfo\.com\.cn$/, // 巨潮资讯：交易所指定披露平台
  /(^|\.)nasdaq\.com$/,
  /(^|\.)nyse\.com$/,
  /(^|\.)cboe\.com$/,
  /(^|\.)cmegroup\.com$/,
  /(^|\.)sgx\.com$/,
  /(^|\.)jpx\.co\.jp$/,
  /(^|\.)londonstockexchange\.com$/,
];

const COMPANY_FILING = [
  /(^|\.)prnewswire\.com$/,
  /(^|\.)businesswire\.com$/,
  /(^|\.)globenewswire\.com$/,
  /(^|\.)accesswire\.com$/,
  /(^|\.)newswire\.com$/,
  /(^|\.)stockhouse\.com$/,
];

const WIRE = [
  /(^|\.)reuters\.com$/,
  /(^|\.)apnews\.com$/,
  /(^|\.)afp\.com$/,
  /(^|\.)bloomberg\.com$/,
  /(^|\.)xinhuanet\.com$/,
  /(^|\.)news\.cn$/,
  /(^|\.)kyodonews\.net$/,
  /(^|\.)upi\.com$/,
  /(^|\.)dpa\.com$/,
  /(^|\.)ansa\.it$/,
];

const INDUSTRY_RESEARCH = [
  /(^|\.)arxiv\.org$/,
  /(^|\.)nature\.com$/,
  /(^|\.)science\.org$/,
  /(^|\.)sciencedaily\.com$/,
  /(^|\.)ieee\.org$/,
  /(^|\.)acm\.org$/,
  /(^|\.)aclweb\.org$/,
  /(^|\.)ssrn\.com$/,
  /(^|\.)nber\.org$/,
  /(^|\.)mckinsey\.com$/,
  /(^|\.)bcg\.com$/,
  /(^|\.)deloitte\.com$/,
  /(^|\.)pwc\.com$/,
  /(^|\.)gartner\.com$/,
  /(^|\.)idc\.com$/,
  /(^|\.)canalys\.com$/,
  /(^|\.)counterpointresearch\.com$/,
  /(^|\.)trendforce\.com$/,
  /(^|\.)csis\.org$/,
  /(^|\.)brookings\.edu$/,
  /(^|\.)carnegieendowment\.org$/,
  /(^|\.)rand\.org$/,
  /(^|\.)chathamhouse\.org$/,
  /(^|\.)news\.mit\.edu$/,
];

const SOCIAL = [
  /(^|\.)news\.ycombinator\.com$/,
  /(^|\.)lobste\.rs$/,
  /(^|\.)reddit\.com$/,
  /(^|\.)x\.com$/,
  /(^|\.)twitter\.com$/,
  /(^|\.)weibo\.com$/,
  /(^|\.)weibo\.cn$/,
  /(^|\.)zhihu\.com$/,
  /(^|\.)xueqiu\.com$/,
  /(^|\.)bsky\.app$/,
  /(^|\.)mastodon\.social$/,
  /(^|\.)threads\.net$/,
  /(^|\.)telegram\.org$/,
  /(^|\.)t\.me$/,
];

function matchesAny(host: string, patterns: RegExp[]): boolean {
  if (!host) return false;
  return patterns.some((pattern) => pattern.test(host));
}

const TYPE_RULES: Array<{ category: SourceCategory; type: RegExp }> = [
  { category: 'regulator', type: /监管|政府|部委|国际组织/ },
  { category: 'exchange', type: /交易所|披露平台/ },
  { category: 'company_filing', type: /公司官方|企业公告/ },
  { category: 'wire', type: /通讯社/ },
  { category: 'industry_research', type: /论文|期刊|研究|大学机构|智库/ },
  { category: 'social', type: /社区|社交/ },
];

/**
 * 七类信源归类。先看域名规则，再看已登记档案的类型文案，最后归为专业媒体。
 * 结果只描述“来源属于哪一类渠道”，不评价内容真假。
 */
export function classifySourceCategory(
  sourceName?: string | null,
  sourceUrl?: string | null,
): SourceCategory {
  const host = mediaKey(sourceName, sourceUrl);
  if (matchesAny(host, SOCIAL)) return 'social';
  if (matchesAny(host, EXCHANGE)) return 'exchange';
  if (matchesAny(host, REGULATOR)) return 'regulator';
  if (matchesAny(host, COMPANY_FILING)) return 'company_filing';
  if (matchesAny(host, WIRE)) return 'wire';
  if (matchesAny(host, INDUSTRY_RESEARCH)) return 'industry_research';

  const profile = mediaProfile(sourceName, sourceUrl);
  if (profile?.type) {
    for (const rule of TYPE_RULES) {
      if (rule.type.test(profile.type)) return rule.category;
    }
    if (/媒体|新闻|财经|科技/.test(profile.type)) return 'professional_media';
  }
  return 'professional_media';
}

export function sourceCategoryLabel(category: SourceCategory): string {
  return SOURCE_CATEGORY_LABELS[category] || SOURCE_CATEGORY_LABELS.professional_media;
}

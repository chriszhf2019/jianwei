import { mediaKey, mediaProfile } from './mediaAuthority';
import { attributionMediaDomain, describeSourceChain } from './sourceAttribution';

export interface SourceGroupInfo {
  key: string;
  label: string;
  known: boolean;
  basis: 'known_group' | 'domain_only';
}

/**
 * 只登记能够明确确认归属关系的域名组。
 * 未登记来源按各自域名分开，不推断母集团，也不把“未知”当作同一来源。
 */
const KNOWN_GROUPS: Array<{ id: string; label: string; domains: string[] }> = [
  {
    id: 'group-people-daily-online',
    label: '人民网系',
    domains: ['people.com.cn'],
  },
  {
    id: 'group-xinhua',
    label: '新华社系',
    domains: ['xinhuanet.com', 'news.cn'],
  },
  {
    id: 'group-cctv',
    label: '中央广播电视总台系',
    domains: ['cctv.com', 'cctv.cn'],
  },
  {
    id: 'group-guangming',
    label: '光明日报系',
    domains: ['gmw.cn'],
  },
];

function hostname(sourceName?: string | null, sourceUrl?: string | null): string {
  return mediaKey(sourceName, sourceUrl).toLowerCase().replace(/^www\./, '');
}

function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function sourceGroupInfo(
  sourceName?: string | null,
  sourceUrl?: string | null
): SourceGroupInfo {
  const host = hostname(sourceName, sourceUrl);
  if (!host) {
    return { key: 'unknown-source', label: '来源未知', known: false, basis: 'domain_only' };
  }
  const matched = KNOWN_GROUPS.find((group) =>
    group.domains.some((domain) => matchesDomain(host, domain))
  );
  if (matched) {
    return { key: matched.id, label: matched.label, known: true, basis: 'known_group' };
  }
  return { key: `domain:${host}`, label: host, known: false, basis: 'domain_only' };
}

export function sourceGroupKey(
  sourceName?: string | null,
  sourceUrl?: string | null
): string {
  return sourceGroupInfo(sourceName, sourceUrl).key;
}

export interface SourceCountInput {
  title?: string | null;
  sourceName?: string | null;
  sourceUrl?: string | null;
}

/**
 * 独立来源计数（3.0.14）：同一事件里，若某篇报道的标题明确引用/转述了另一家媒体
 * （「据路透社报道」「央视新闻：…」），而被引用媒体也在本事件内有报道，
 * 引用方与被引用方归为同一组——转载/转述不重复计为独立来源。
 *
 * 只在事件内部有被引用媒体的直接报道时合并，不靠名字猜域名；
 * 引用关系不明显或只引用匿名消息时保持原分组（宁多标待确认，不擅自认定独立）。
 */
export function independentSourceKeys(articles: SourceCountInput[]): Set<string> {
  const keys = articles.map((article) => sourceGroupKey(article.sourceName, article.sourceUrl));
  const labels = articles.map((article) =>
    (mediaProfile(article.sourceName, article.sourceUrl)?.displayName || article.sourceName || '').trim(),
  );
  const groups = new Set<string>();
  articles.forEach((article, index) => {
    let key = keys[index] || 'unknown-source';
    let chain: ReturnType<typeof describeSourceChain> | null = null;
    try {
      chain = describeSourceChain(article.title || '', article.sourceName, article.sourceUrl);
    } catch {
      chain = null;
    }
    if (chain?.citedKind === 'media' && chain.citedSource) {
      const cited = chain.citedSource;
      // 优先把被引用媒体解析到登记域名：转述方与被转述方落进同一组。
      const citedDomain = attributionMediaDomain(cited);
      if (citedDomain) {
        const citedKey = sourceGroupKey(citedDomain, null);
        if (citedKey && citedKey !== 'unknown-source') key = citedKey;
      } else {
        // 没有登记域名时，只在本事件内确有该媒体的报道时合并。
        const targetIndex = labels.findIndex(
          (label, other) =>
            other !== index && label && (label.includes(cited) || cited.includes(label)),
        );
        if (targetIndex >= 0) key = keys[targetIndex] || key;
      }
    }
    groups.add(key);
  });
  return groups;
}

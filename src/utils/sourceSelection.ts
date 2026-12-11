import { SOURCE_CATALOG } from '../data/sourceCatalog';
import type { NewsArticle } from '../types';
import { mediaKey } from './mediaAuthority';

function addDomain(set: Set<string>, value?: string | null): void {
  const domain = mediaKey(value || '', value || '');
  if (domain) set.add(domain);
}

function feedDomains(feedUrl: string): Set<string> {
  const domains = new Set<string>();
  const source = SOURCE_CATALOG.find((item) => item.url === feedUrl);
  addDomain(domains, feedUrl);
  if (source) {
    for (const domain of source.acceptedDomains || []) addDomain(domains, domain);
  }
  return domains;
}

/** 当前启用的外部信源域名集合；自定义 RSS 按其 URL 主机名放行。 */
export function activeFeedDomains(feedUrls: string[]): Set<string> {
  const domains = new Set<string>();
  for (const feedUrl of feedUrls) {
    for (const domain of feedDomains(feedUrl)) domains.add(domain);
  }
  return domains;
}

/** 某个 RSS 条目是否仍属于该订阅源域名；用于过滤跨域广告、活动页和赞助内容。 */
export function isArticleUrlAllowedForFeed(feedUrl: string, articleUrl: string): boolean {
  const article = mediaKey('', articleUrl);
  if (!article) return false;
  // 仅测试夹具使用：本地 RSS 测试源需要一个源携带多个媒体域名来验证“同稿多源”。
  // 生产默认关闭，公网订阅源仍强制同域准入。
  if (process.env.JIANWEI_ALLOW_CROSS_DOMAIN_FEEDS === "1") return true;
  return [...feedDomains(feedUrl)].some(
    (allowed) => article === allowed || article.endsWith(`.${allowed}`) || allowed.endsWith(`.${article}`)
  );
}

function articleDomain(article: Pick<NewsArticle, 'sourceName' | 'sourceUrl'>): string {
  return mediaKey(article.sourceName, article.sourceUrl);
}

/** 已有深度分析的文章：即使信源被移除，也必须保留，避免重新摄取时丢失深读成果。 */
function hasDeepAnalysis(article: Partial<NewsArticle>): boolean {
  return Boolean(
    article.sevenElements ||
      article.coreLogic ||
      article.bullBearDebate ||
      (Array.isArray(article.spectrumLayers) && article.spectrumLayers.length > 0) ||
      (Array.isArray(article.rippleEffect?.stages) && article.rippleEffect.stages.length > 0) ||
      (Array.isArray(article.backstoryTimeline) && article.backstoryTimeline.length > 0)
  );
}

/**
 * 外部文章只保留当前启用的 RSS 来源。站内用户投递、编辑内容和旧的非外部文章不在此过滤。
 * 已有深度分析的文章始终保留：信源可以下线，但已经生成的认知成果不能丢。
 */
export function filterArticlesByActiveFeeds<
  T extends Partial<NewsArticle> & Pick<NewsArticle, 'isExternal' | 'sourceName' | 'sourceUrl'>
>(articles: T[], feedUrls: string[]): T[] {
  if (feedUrls.length === 0) {
    return articles.filter((article) => !article.isExternal || hasDeepAnalysis(article));
  }
  const domains = activeFeedDomains(feedUrls);
  return articles.filter((article) => {
    if (!article.isExternal) return true;
    if (hasDeepAnalysis(article)) return true;
    const domain = articleDomain(article);
    if (!domain) return false;
    // 订阅地址常放在子域上（rss.arxiv.org、rss.sciencedaily.com），文章却发在主域。
    // 只按「文章域是订阅域的子域」判断会把这整批文章滤掉：启动去重看不到它们，
    // 每次重启都重新入库（2026-11-24 观察期同一批 773 篇 arXiv 被存了三份），
    // 服务端事件也从不包含这些文章。因此与 isArticleUrlAllowedForFeed 保持一致，双向接受父子域。
    return [...domains].some(
      (allowed) =>
        domain === allowed ||
        domain.endsWith(`.${allowed}`) ||
        allowed.endsWith(`.${domain}`)
    );
  });
}

/**
 * 服务端装载语料时的信源过滤：信源列表为空时不过滤。
 *
 * 空列表（.env 丢失、设置库没迁过来、首次部署还没配信源）如果用
 * filterArticlesByActiveFeeds，内存里只剩“非外部 + 有深度分析”的文章，
 * 随后任意一次 persistCorpus 都会把 articles 表里其余行整批删除，事件重建跟着退役。
 * 2026-11-24 的迁移演练在数据库副本上复现过：一次启动删掉 5,093 篇文章、退役 1,316 个事件。
 * “没有任何信源”不是“所有信源都已下线”的有效配置，这时保守放行并告警。
 */
export function filterArticlesForConfiguredFeeds<
  T extends Partial<NewsArticle> & Pick<NewsArticle, 'isExternal' | 'sourceName' | 'sourceUrl'>
>(articles: T[], feedUrls: string[]): T[] {
  if (feedUrls.length === 0) {
    console.warn('[corpus] 未配置任何 RSS 信源，跳过按信源过滤，避免整批删除外部文章。');
    return articles;
  }
  return filterArticlesByActiveFeeds(articles, feedUrls);
}

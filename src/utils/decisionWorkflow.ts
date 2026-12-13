import type {
  ClaimRecord,
  DecisionPacket,
  EventRecord,
  EvidenceRecord,
  EvidenceRelation,
  NewsArticle,
  WatchlistItem,
} from '../types';
import { articleSortTime } from './articleTime';
import { headlineSimilarity, normalizeHeadline } from './evidenceProfile';
import { isQuoteVerified } from '../shared/verifiedQuoteIndex';
import { independentSourceKeys } from './sourceGrouping';
import { extractVerbatimQuote } from './quoteExtraction';
import { buildTopicClusters, type TopicCluster } from './topicCluster';

const DAY_MS = 24 * 60 * 60 * 1000;

function hashText(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function stableId(prefix: string, seed: string): string {
  return `${prefix}_${hashText(seed)}`;
}

function articleTime(article: NewsArticle): number {
  return articleSortTime(article);
}

function uniqueStrings(values: Array<string | undefined | null>): string[] {
  return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
}

function eventAnchor(cluster: TopicCluster): NewsArticle | undefined {
  return [...cluster.articles].sort((left, right) => {
    const timeDiff = articleTime(left) - articleTime(right);
    if (timeDiff !== 0) return timeDiff;
    return String(left.id).localeCompare(String(right.id));
  })[0];
}

function eventSeed(cluster: TopicCluster): string {
  // Each article belongs to exactly one cluster, so its anchor article is a
  // collision-free deterministic identity even when several events mention the
  // same company or institution.
  return String(eventAnchor(cluster)?.id || cluster.topicTitle || 'event');
}

function evidenceRelation(value: unknown): EvidenceRelation {
  return value === 'contradicts' || value === 'context' || value === 'missing'
    ? value
    : 'supports';
}

function evidenceSourceType(value: unknown): EvidenceRecord['sourceType'] {
  return value === 'primary_document' ||
    value === 'official_statement' ||
    value === 'reported_media' ||
    value === 'user_document'
    ? value
    : 'unknown';
}

function evidenceVerification(value: unknown): EvidenceRecord['verification'] {
  return value === 'linked' ||
    value === 'quote_verified' ||
    value === 'quote_not_found' ||
    value === 'quote_too_short' ||
    value === 'blocked' ||
    value === 'paraphrase'
    ? value
    : 'unverified';
}

function buildEventArtifacts(cluster: TopicCluster): {
  event: EventRecord;
  claims: ClaimRecord[];
  evidence: EvidenceRecord[];
} {
  const eventId = stableId('evt', eventSeed(cluster));
  const now = new Date().toISOString();
  const sortedArticles = [...cluster.articles].sort((left, right) => articleTime(left) - articleTime(right));
  const latestArticle = sortedArticles[sortedArticles.length - 1];
  const claims: ClaimRecord[] = [];
  const evidence: EvidenceRecord[] = [];
  const claimByText = new Map<string, ClaimRecord>();

  for (const article of sortedArticles) {
    const claimText =
      String(article.oneSentenceVerdict || '').trim() ||
      String(article.sevenElements?.what || '').trim() ||
      String(article.title || '').trim();
    if (!claimText) continue;

    const claimKey = normalizeHeadline(claimText).slice(0, 80);
    let claim = claimByText.get(claimKey);
    if (!claim) {
      claim = {
        id: stableId('clm', `${eventId}|${claimKey}`),
        eventId,
        text: claimText,
        verdict: article.evidenceChain?.some((item) => item.relation === 'contradicts')
          ? 'contested'
          : article.evidenceChain?.length
            ? 'supported'
            : 'inference',
        generatedBy: article.aiFieldMeta ? 'model' : 'deterministic',
        evidenceIds: [],
        createdAt: article.publishedAt || now,
        updatedAt: article.publishedAt || now,
      };
      claimByText.set(claimKey, claim);
      claims.push(claim);
    }

    const chain = article.evidenceChain || [];
    if (chain.length === 0) {
      const evidenceId = stableId('evd', `${eventId}|${claim.id}|${article.id}|source`);
      // 有已保存全文时，优先取正文里的逐字句子做引句：这类引句能进自动核验队列；
      // 取不到（摘要稿、正文与主张无交集）才退回摘要/标题的转述，并如实标注。
      const verbatim =
        article.sourceUrl && article.contentBasis === 'full_article'
          ? extractVerbatimQuote(article.content, claimText)
          : null;
      const quoteText = (() => {
        // 已经逐字命中过的摘要/标题句，优先于"取自正文但尚未在线核验"的抽取句。
        // 展示引文就该展示真正证明过的那句：入库闸门对齐的正是摘要/标题这一层，
        // 若这里固定优先正文抽取句，闸门升上来的档位在界面上永远读不出来。
        const summaryQuote = article.summary || article.title;
        // 服务端随列表下发的「这句确实在来源页命中过」原句。正文被截到 1200 字后，
        // 命中句往往落在截断之外，靠 extractVerbatimQuote 再撞一次指纹是撞不到的——
        // 本地实测这会把 C 档从 524 打回 386。结论已经存过，就直接用结论。
        const archived = (article.verifiedQuotes || []).find((q) =>
          isQuoteVerified(article.sourceUrl, q)
        );
        if (archived) return archived;
        return isQuoteVerified(article.sourceUrl, summaryQuote) ? summaryQuote : verbatim || summaryQuote;
      })();
      const verifiedHit = isQuoteVerified(article.sourceUrl, quoteText);
      evidence.push({
        id: evidenceId,
        eventId,
        claimId: claim.id,
        articleId: article.id,
        relation: 'context',
        sourceType: 'reported_media',
        sourceName: article.sourceName || '未标注来源',
        sourceUrl: article.sourceUrl,
        publishedAt: article.publishedAt || article.sourceDate || article.date,
        quote: quoteText,
        // 顺序：已有核验结论 > 取自正文的逐字句 > 摘要/标题转述 > 无链接。
        // 第一档是证据环接上后新增的：来源页真的逐字命中过这句话，
        // 就不再是"待核验"，而是已核验——这由 source_checks 的内容级索引判定，
        // 因此事件重新聚类、证据 id 变化之后仍然接得上。
        verification: verifiedHit
          ? 'quote_verified'
          : verbatim
            ? 'linked'
            : article.sourceUrl
              ? 'paraphrase'
              : 'unverified',
        note: verifiedHit
          ? '来源页面正文已逐字命中这条引文（自动核验留存的结论）。'
          : verbatim
            ? '引句取自文章正文的逐字句子，等待在线核验原文是否仍一致。'
            : article.sourceUrl
              ? '引句为入库摘要/标题的转述，不是原文逐字句；原文是否支持请看来源链接。'
              : '缺少原文链接；引句为入库摘要/标题的转述。',
      });
      claim.evidenceIds.push(evidenceId);
      continue;
    }

    for (const [index, item] of chain.entries()) {
      const evidenceId = stableId('evd', `${eventId}|${claim.id}|${article.id}|${item.id || index}`);
      const itemQuote = item.quote || item.sourceFact;
      const itemVerified = isQuoteVerified(item.sourceUrl || article.sourceUrl, itemQuote);
      const record: EvidenceRecord = {
        id: evidenceId,
        eventId,
        claimId: claim.id,
        articleId: article.id,
        relation: evidenceRelation(item.relation),
        sourceType: evidenceSourceType(item.sourceType),
        sourceName: item.sourceName || article.sourceName || '未标注来源',
        sourceUrl: item.sourceUrl || article.sourceUrl,
        publishedAt: item.publishedAt || article.publishedAt,
        quote: itemQuote,
        verification: itemVerified ? 'quote_verified' : evidenceVerification(item.verificationStatus),
        matchedOffset: item.matchedOffset,
        note: item.verificationNote,
      };
      evidence.push(record);
      claim.evidenceIds.push(evidenceId);
    }
  }

  if (evidence.length === 0) {
    const claim = claims[0];
    if (claim) {
      const evidenceId = stableId('evd', `${eventId}|missing`);
      evidence.push({
        id: evidenceId,
        eventId,
        claimId: claim.id,
        relation: 'missing',
        sourceType: 'unknown',
        sourceName: '缺失证据',
        verification: 'unverified',
        note: '当前语料没有可映射到结论的逐条证据，请回到原文核对。',
      });
      claim.evidenceIds.push(evidenceId);
    }
  }

  claimByText.forEach((claim) => {
    const relations = evidence.filter((item) => item.claimId === claim.id);
    if (relations.some((item) => item.relation === 'contradicts')) claim.verdict = 'contested';
    else if (relations.some((item) => item.relation === 'supports')) claim.verdict = 'supported';
    else if (relations.some((item) => item.relation === 'missing')) claim.verdict = 'unknown';
  });

  const independentSources = independentSourceKeys(sortedArticles);
  const latestTime = latestArticle ? articleTime(latestArticle) : 0;
  const firstTime = sortedArticles[0] ? articleTime(sortedArticles[0]) : 0;
  const recentArticles = sortedArticles.filter((article) => articleTime(article) >= Date.now() - DAY_MS);
  const contradictions = evidence
    .filter((item) => item.relation === 'contradicts')
    .map((item) => item.quote || item.note || item.sourceName);
  const missing = evidence
    .filter((item) => item.relation === 'missing' || !item.sourceUrl)
    .map((item) => item.note || `缺少来源链接：${item.sourceName}`);

  const event: EventRecord = {
    id: eventId,
    canonicalTitle: cluster.topicTitle,
    summary: latestArticle?.summary || latestArticle?.title || cluster.topicTitle,
    watchlistIds: [],
    articleIds: sortedArticles.map((article) => article.id),
    claimIds: claims.map((claim) => claim.id),
    evidenceIds: evidence.map((item) => item.id),
    state: recentArticles.length > 0 ? (sortedArticles.length > 1 ? 'changed' : 'new') : 'stable',
    delta: {
      newFacts: uniqueStrings(recentArticles.slice(-2).map((article) => article.title)),
      changedFacts: uniqueStrings(sortedArticles.slice(-3).map((article) => article.title)),
      contradictions: uniqueStrings(contradictions),
      missingEvidence: uniqueStrings(missing),
    },
    firstSeenAt: firstTime ? new Date(firstTime).toISOString() : latestArticle?.publishedAt || now,
    lastChangedAt: latestTime ? new Date(latestTime).toISOString() : latestArticle?.publishedAt || now,
    sourceCount: new Set(sortedArticles.map((article) => article.sourceName).filter(Boolean)).size,
    independentSourceCount: independentSources.size,
  };

  return { event, claims, evidence };
}

export interface EventBundle {
  event: EventRecord;
  claims: ClaimRecord[];
  evidence: EvidenceRecord[];
  articles: NewsArticle[];
}

// 缓存键是数组身份，但同时记下当时数组的长度：采集会原地 push 新文章
// （server/corpus.ts appendFeedItems），只按身份命中会把新文章挡在事件之外。
const eventBundleCache = new WeakMap<NewsArticle[], Map<number, { length: number; bundles: EventBundle[] }>>();

export function buildEventBundles(
  articles: NewsArticle[],
  maxEvents = Number.MAX_SAFE_INTEGER
): EventBundle[] {
  let cachedByLimit = eventBundleCache.get(articles);
  if (!cachedByLimit) {
    cachedByLimit = new Map();
    eventBundleCache.set(articles, cachedByLimit);
  }
  const cached = cachedByLimit.get(maxEvents);
  if (cached && cached.length === articles.length) return cached.bundles;
  const bundles = buildTopicClusters(articles, maxEvents).map((cluster) => ({
    ...buildEventArtifacts(cluster),
    articles: cluster.articles,
  }));
  cachedByLimit.set(maxEvents, { length: articles.length, bundles });
  return bundles;
}

export function findEventBundleById(articles: NewsArticle[], eventId: string): EventBundle | null {
  return buildEventBundles(articles).find((bundle) => bundle.event.id === eventId) || null;
}

export function findEventBundleForArticle(
  articles: NewsArticle[],
  articleId: string
): EventBundle | null {
  return buildEventBundles(articles).find((bundle) =>
    bundle.event.articleIds.includes(articleId)
  ) || null;
}

function eventText(articles: NewsArticle[], event: EventRecord): string {
  const articleText = articles.flatMap((article) => [
    article.title,
    article.summary,
    article.oneSentenceVerdict,
    ...(article.tags || []),
    ...(article.entityMentions || []).map((entity) => entity.name),
  ]);
  return [event.canonicalTitle, event.summary, ...articleText].join(' ').toLowerCase();
}

export function eventMatchesWatchlist(
  event: EventRecord,
  watchlist: WatchlistItem,
  articles: NewsArticle[]
): boolean {
  if (watchlist.relatedArticleIds.some((id) => event.articleIds.includes(id))) return true;
  const eventArticles = articles.filter((article) => event.articleIds.includes(article.id));
  const haystack = `${eventText(eventArticles, event)}`;
  const needles = [watchlist.title, ...watchlist.aliases].map((value) => value.trim().toLowerCase()).filter(Boolean);
  if (needles.some((needle) => keywordMatches(haystack, needle))) return true;
  return eventArticles.some((article) =>
    (article.entityMentions || []).some((entity) => {
      const name = entity.name.trim().toLowerCase();
      return needles.some((needle) => keywordMatches(name, needle));
    })
  );
}

function keywordMatches(text: string, needle: string): boolean {
  if (!needle) return false;
  if (/^[a-z0-9.+#-]{1,3}$/i.test(needle)) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i').test(text);
  }
  return text.includes(needle);
}

export function relatedEventsForWatchlist(
  watchlist: WatchlistItem,
  bundles: EventBundle[]
): EventBundle[] {
  return bundles
    .filter((bundle) => eventMatchesWatchlist(bundle.event, watchlist, bundle.articles))
    .sort(
      (left, right) =>
        Date.parse(right.event.lastChangedAt) - Date.parse(left.event.lastChangedAt)
    );
}

export function isEventChangedSince(event: EventRecord, sinceIso: string): boolean {
  const since = Date.parse(sinceIso);
  const changed = Date.parse(event.lastChangedAt);
  if (!Number.isFinite(since) || !Number.isFinite(changed)) return true;
  return changed >= since;
}

export function createDecisionPacketDraft(input: {
  event: EventRecord;
  claims: ClaimRecord[];
  evidence: EvidenceRecord[];
  articles: NewsArticle[];
  watchlist: WatchlistItem;
  ownerUserId?: string;
  sourceEventVersion?: {
    id?: string;
    capturedAt: string;
  };
}): DecisionPacket {
  const now = new Date();
  const reviewAt = new Date(now.getTime() + 30 * DAY_MS).toISOString();
  return {
    id: stableId('dp', `${input.watchlist.id}|${input.event.id}|${now.toISOString()}|${Math.random()}`),
    ownerUserId: input.ownerUserId || 'local',
    watchlistId: input.watchlist.id,
    primaryEventId: input.event.id,
    sourceEventVersionId: input.sourceEventVersion?.id,
    sourceEventVersionAt: input.sourceEventVersion?.capturedAt,
    eventSnapshot: {
      event: {
        ...input.event,
        articleIds: [...input.event.articleIds],
        claimIds: [...input.event.claimIds],
        evidenceIds: [...input.event.evidenceIds],
        delta: {
          newFacts: [...input.event.delta.newFacts],
          changedFacts: [...input.event.delta.changedFacts],
          contradictions: [...input.event.delta.contradictions],
          missingEvidence: [...input.event.delta.missingEvidence],
        },
      },
      claims: input.claims.map((claim) => ({
        ...claim,
        evidenceIds: [...claim.evidenceIds],
      })),
      evidence: input.evidence.map((item) => ({ ...item })),
      articles: input.event.articleIds
        .map((articleId) => {
          const article = input.articles.find((item) => item.id === articleId);
          return article
            ? {
                id: article.id,
                title: article.title,
                sourceName: article.sourceName,
                sourceUrl: article.sourceUrl,
                publishedAt: article.publishedAt,
                sourceDate: article.sourceDate,
                date: article.date,
              }
            : null;
        })
        .filter((article): article is NonNullable<typeof article> => Boolean(article)),
      frozenAt: now.toISOString(),
    },
    decisionType: 'observe',
    title: input.event.canonicalTitle,
    thesis: input.event.summary,
    changeSince: input.event.delta.newFacts.join('；'),
    claimIds: input.claims.map((claim) => claim.id),
    evidenceIds: input.evidence.map((item) => item.id),
    keyAssumptions: [...input.watchlist.keyAssumptions],
    alternatives: [],
    invalidationSignals: [...input.watchlist.invalidationSignals],
    confidence: 50,
    reviewAt,
    status: 'draft',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}

export function suggestWatchlistForEvent(
  watchlists: WatchlistItem[],
  bundle: EventBundle
): WatchlistItem | null {
  return watchlists.find((watchlist) => eventMatchesWatchlist(bundle.event, watchlist, bundle.articles)) || null;
}

export function similaritySeededEventId(left: string, right: string): string {
  return stableId('evt', `${normalizeHeadline(left)}|${headlineSimilarity(left, right)}`);
}

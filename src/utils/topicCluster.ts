import type { NewsArticle } from '../types';
import { articleSortTime, formatArticleTime } from './articleTime';
import { headlineSimilarity, normalizeHeadline } from './evidenceProfile';
import { canonicalEntityName } from './entityGraph';
import { mediaProfile, mediaKey } from './mediaAuthority';
import { sourceGroupKey } from './sourceGrouping';
import { textOverlap } from './syndication';

export type MediaPerspective = 'official' | 'commercial' | 'global' | 'independent';

export interface TimelineEventNode {
  time: string;
  formattedTime: string;
  sourceName: string;
  sourceTier: 'A' | 'B' | 'C' | 'other';
  title: string;
  articleId: string;
  summary: string;
  perspective: MediaPerspective;
  url?: string;
}

export interface TopicCluster {
  id: string;
  topicTitle: string;
  articles: NewsArticle[];
  timeSpan: {
    start: string;
    end: string;
    durationHours: number;
  };
  sharedEntities: string[];
  mediaSpectrum: {
    official: NewsArticle[];
    commercial: NewsArticle[];
    global: NewsArticle[];
    independent: NewsArticle[];
  };
  timeline: TimelineEventNode[];
  narrativeSummary: {
    officialFocus: string;
    marketFocus: string;
    globalFocus: string;
  };
}

// 与 decisionWorkflow 的事件缓存同理：键是数组身份，另记数组长度，
// 采集原地 push 新文章后必须重算，否则新文章不会进入聚类。
const topicClusterCache = new WeakMap<NewsArticle[], Map<number, { length: number; clusters: TopicCluster[] }>>();

function titleGrams(title: string): Set<string> {
  const normalized = normalizeHeadline(title);
  if (!normalized) return new Set();
  if (normalized.length === 1) return new Set([normalized]);
  const grams = new Set<string>();
  for (let index = 0; index < normalized.length - 1; index += 1) {
    grams.add(normalized.slice(index, index + 2));
  }
  return grams;
}

function quickTitleOverlap(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const gram of left) {
    if (right.has(gram)) shared += 1;
  }
  return shared / Math.min(left.size, right.size);
}

/**
 * 模板化标题的主体识别（3.0 验收 · 案例四演练）。
 *
 * “沪光股份：拟5000万元—1亿元回购公司股份”和“金雷股份：拟…”只有主体不同，
 * 标题相似度仍然极高，会被并成同一个事件，进而让不同公司看起来像在互相矛盾。
 * 这里取标题开头的主体名（到首个冒号/逗号或常见动词为止）：若两条标题主体不同、
 * 其余文字几乎一致，就判为不同事件——宁可分开等人工合并，也不把两家公司并成一条。
 */
function titleSubject(title: string): { subject: string; rest: string } | null {
  const text = String(title || '').trim();
  const match = text.match(/^(.{2,16}?)(?=[：:]|[，,]|披露|公告|宣布)/);
  if (!match) return null;
  const subject = normalizeHeadline(match[1]);
  if (subject.length < 2 || subject.length > 12) return null;
  const rest = normalizeHeadline(text.slice(match[1].length));
  if (rest.length < 6) return null;
  return { subject, rest };
}

function subjectGrams(text: string): Set<string> {
  const grams = new Set<string>();
  for (let index = 0; index < text.length - 1; index += 1) {
    grams.add(text.slice(index, index + 2));
  }
  return grams;
}

function sameTemplateSubject(left: string, right: string): boolean {
  if (left === right) return true;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  if (short.length >= 2 && long.includes(short)) return true;
  const a = subjectGrams(left);
  const b = subjectGrams(right);
  if (a.size === 0 || b.size === 0) return false;
  let shared = 0;
  for (const gram of a) if (b.has(gram)) shared += 1;
  return (2 * shared) / (a.size + b.size) >= 0.5;
}

const COMPANY_SUBJECT_RE = /(股份|集团|公司|控股|新材|科技|精密|电子|通信|电气|医药|制药|能源|电力|矿业|啤酒|银行|证券|传媒|汽车|环保|智能|工业|重工|光电|半导体|地产|航空|物流|食品|乳业|家居|建材)$/;

function templateOnlySubjectDifference(leftTitle: string, rightTitle: string): boolean {
  const left = titleSubject(leftTitle);
  const right = titleSubject(rightTitle);
  if (!left || !right) return false;
  if (sameTemplateSubject(left.subject, right.subject)) return false;
  // 数字位不同不算“别的内容”：“拟10派6.7元”与“拟10派10元”仍是同一句模板。
  const strip = (value: string) => value.replace(/[0-9０-９]/g, "#");
  const a = strip(left.rest);
  const b = strip(right.rest);
  // 最保守的一档：除了主体，其余文字（忽略数字）完全一样。
  if (a === b) return true;
  // 稍宽的一档：主体双方都是公司名，且其余文字极为接近。
  if (COMPANY_SUBJECT_RE.test(left.subject) && COMPANY_SUBJECT_RE.test(right.subject)) {
    const gramsA = subjectGrams(a);
    const gramsB = subjectGrams(b);
    if (gramsA.size === 0 || gramsB.size === 0) return false;
    let shared = 0;
    for (const gram of gramsA) if (gramsB.has(gram)) shared += 1;
    return (2 * shared) / (gramsA.size + gramsB.size) >= 0.95;
  }
  return false;
}

/** Determine perspective category based on media tier and domain */
export function classifyMediaPerspective(article: NewsArticle): { perspective: MediaPerspective; tier: 'A' | 'B' | 'C' | 'other' } {
  const profile = mediaProfile(article.sourceName, article.sourceUrl);
  const domain = mediaKey(article.sourceName, article.sourceUrl);

  const isGlobal =
    /(\.dj\.com|reuters\.com|bloomberg\.com|wsj\.com|ft\.com|technologyreview\.com|bbc\.com|nytimes\.com|cnbc\.com)/i.test(domain) ||
    /^(wsj|ft|reuters|bloomberg|mit)/i.test(article.sourceName || '');

  if (isGlobal) {
    return { perspective: 'global', tier: profile?.tier || 'B' };
  }

  if (profile?.tier === 'A' || /(people\.com\.cn|xinhuanet\.com|news\.cn|cctv\.com|gmw\.cn|gov\.cn)/i.test(domain)) {
    return { perspective: 'official', tier: 'A' };
  }

  if (profile?.tier === 'B' || /(cls\.cn|caixin\.com|yicai\.com|ithome\.com|tmtpost\.com|thepaper\.cn|wallstreetcn)/i.test(domain)) {
    return { perspective: 'commercial', tier: 'B' };
  }

  return { perspective: 'independent', tier: profile?.tier || 'C' };
}

const PERSON_TOKEN_RE =
  /(?:创始人|联合创始人|制作人|董事长|总裁|CEO|CTO|COO|负责人|主理人|导演|作者|发言人|教授|研究员|首席[\u4e00-\u9fa5]{0,4})\s*([\u4e00-\u9fa5]{2,4})/g;
const QUOTED_WORK_RE = /《([^》]{4,40})》/g;

function collectTokens(text: string, re: RegExp): Set<string> {
  const set = new Set<string>();
  for (const match of String(text || '').matchAll(re)) {
    // 「制作人冯骥发 8000 字」会把动词一起吞进来，去掉尾部动作词再比对。
    const token = String(match[1] || '')
      .trim()
      .replace(/(表示|发布|发文|撰文|发|说|称|谈|写)+$/, '');
    if (token.length >= 2) set.add(token);
  }
  return set;
}

/**
 * 同源「同一篇长文/同一份文件」的多篇摘编应归入同一事件（3.0.20）。
 *
 * 判定要求同时满足：同一媒体、24 小时内、标题/摘要里出现同一位署名人物
 * （创始人 / 制作人 / CEO …）且引用同一份《作品/文件》。三条只共享「冯骥」
 * 或只共享《黑神话：悟空》都不够，避免把同一人的不同事件硬并在一起。
 */
function sharesStoryThread(left: NewsArticle, right: NewsArticle): boolean {
  const leftText = `${left.title || ''} ${String(left.summary || '').slice(0, 300)}`;
  const rightText = `${right.title || ''} ${String(right.summary || '').slice(0, 300)}`;
  const leftPeople = collectTokens(leftText, PERSON_TOKEN_RE);
  const rightPeople = collectTokens(rightText, PERSON_TOKEN_RE);
  let samePerson = false;
  for (const person of leftPeople) {
    if (rightPeople.has(person)) {
      samePerson = true;
      break;
    }
  }
  if (!samePerson) return false;
  const leftWorks = collectTokens(leftText, QUOTED_WORK_RE);
  for (const work of leftWorks) {
    if (rightText.includes(`《${work}》`)) return true;
  }
  return false;
}

function extractEntities(article: NewsArticle): Set<string> {
  return new Set(
    (article.entityMentions || [])
      .map((item) => canonicalEntityName(item.name))
      .filter(Boolean)
  );
}

export interface TopicClusterOptions {
  /**
   * 模板标题主体守卫（默认开启）。仅用于影响面测量时关掉它，与旧行为做 A/B 对比；
   * 生产调用一律使用默认值。
   */
  subjectGuard?: boolean;
}

/** Group multiple articles into Topic Clusters by entity overlap, similarity, and time window */
export function buildTopicClusters(
  articles: NewsArticle[],
  maxClusters = 12,
  options: TopicClusterOptions = {}
): TopicCluster[] {
  if (!articles || articles.length === 0) return [];
  const subjectGuard = options.subjectGuard !== false;
  const cacheKey = subjectGuard ? maxClusters : -maxClusters - 1;
  let cachedByLimit = topicClusterCache.get(articles);
  if (!cachedByLimit) {
    cachedByLimit = new Map();
    topicClusterCache.set(articles, cachedByLimit);
  }
  const cached = cachedByLimit.get(cacheKey);
  if (cached && cached.length === articles.length) return cached.clusters;

  // Group items using connected graph
  const prepared = articles.map((art) => ({
    article: art,
    entities: extractEntities(art),
    titleGrams: titleGrams(art.title),
    time: articleSortTime(art),
    groupKey: sourceGroupKey(art.sourceName, art.sourceUrl),
  }));

  // —— 候选对预计算（行为保持不变的前置优化）——
  // 任何能通过闸门的配对必然共享至少一个标题二元组（quickTitle > 0 的必要条件），
  // 因此「标题 bigram 倒排索引 + 72h 时间分桶」生成的候选集是全量两两对比的精确超集：
  // 闸门判定与原来逐对扫描完全一致，只是跳过了注定失败的配对。
  const gramPostings = new Map<string, number[]>();
  prepared.forEach((item, index) => {
    for (const gram of item.titleGrams) {
      const list = gramPostings.get(gram);
      if (list) list.push(index);
      else gramPostings.set(gram, [index]);
    }
  });

  const TIME_BUCKET_MS = 72 * 3_600_000;
  // time=0（缺时间）在原实现中 timeDiff 恒为 0，可与任何条目配对；用 -1 表示通配桶。
  const timeBuckets = prepared.map((item) =>
    item.time > 0 ? Math.floor(item.time / TIME_BUCKET_MS) : -1
  );

  const candidatesOf = (rootIndex: number): number[] => {
    const seen = new Set<number>();
    const rootBucket = timeBuckets[rootIndex];
    for (const gram of prepared[rootIndex].titleGrams) {
      const list = gramPostings.get(gram);
      if (!list) continue;
      for (const j of list) {
        if (j <= rootIndex || seen.has(j)) continue;
        const bucketJ = timeBuckets[j];
        if (rootBucket !== -1 && bucketJ !== -1 && Math.abs(rootBucket - bucketJ) > 1) continue;
        seen.add(j);
      }
    }
    return [...seen].sort((a, b) => a - b);
  };

  const clusters: Array<typeof prepared> = [];
  const assigned = new Set<string>();

  for (let i = 0; i < prepared.length; i += 1) {
    const root = prepared[i];
    if (assigned.has(root.article.id)) continue;

    const currentCluster = [root];
    assigned.add(root.article.id);

    for (const j of candidatesOf(i)) {
      const candidate = prepared[j];
      if (assigned.has(candidate.article.id)) continue;

      // Check time proximity (within 72 hours)
      const timeDiff =
        root.time && candidate.time
          ? Math.abs(root.time - candidate.time) / 3_600_000
          : 0;
      if (timeDiff > 72) continue;

      let hasKeyEntity = false;
      for (const e of root.entities) {
        if (candidate.entities.has(e)) {
          hasKeyEntity = true;
          break;
        }
      }
      const sameCategory = root.article.category === candidate.article.category;
      const sameSource = Boolean(root.groupKey && root.groupKey === candidate.groupKey);
      const quickTitle = quickTitleOverlap(root.titleGrams, candidate.titleGrams);
      const threadMatch = sameSource && timeDiff <= 24 && sharesStoryThread(root.article, candidate.article);
      if (!threadMatch && ((!hasKeyEntity && quickTitle < 0.3) || (hasKeyEntity && quickTitle < 0.18))) continue;

      // 只有主体不同、其余文字几乎相同的模板标题：不是同一个事件。
      if (!threadMatch && subjectGuard && templateOnlySubjectDifference(root.article.title, candidate.article.title)) continue;

      const titleSim = headlineSimilarity(root.article.title, candidate.article.title);
      // A shared company/entity is not enough to merge two distinct events.
      // Same-source items need near-duplicate headlines or highly overlapping
      // summaries; cross-source items may use a slightly wider entity-assisted gate.
      let isMatch = threadMatch || (sameSource
        ? titleSim >= 0.5
        : titleSim >= 0.46 ||
          (hasKeyEntity && titleSim >= 0.3) ||
          (titleSim >= 0.38 && sameCategory));
      if (!isMatch && hasKeyEntity && titleSim >= 0.18) {
        const textSim = textOverlap(
          `${root.article.title} ${root.article.summary || ''}`,
          `${candidate.article.title} ${candidate.article.summary || ''}`
        );
        isMatch = sameSource
          ? (titleSim >= 0.34 && textSim >= 0.32) ||
            (textSim >= 0.58 && titleSim >= 0.24)
          : textSim >= 0.42 && titleSim >= 0.18;
      }

      if (isMatch) {
        currentCluster.push(candidate);
        assigned.add(candidate.article.id);
      }
    }

    // Keep every article in the event layer. A single official release is a
    // valid event and must not disappear merely because no second story exists.
    if (currentCluster.length >= 1) {
      clusters.push(currentCluster);
    }
  }

  // Convert to TopicCluster objects
  const output: TopicCluster[] = clusters.map((c, idx) => {
    const clusterArticles = c.map((item) => item.article);
    // Sort chronologically
    clusterArticles.sort((a, b) => articleSortTime(a) - articleSortTime(b));

    const timestamps = clusterArticles
      .map((a) => articleSortTime(a))
      .filter((t) => t > 0);

    const minTime = timestamps.length > 0 ? Math.min(...timestamps) : Date.now();
    const maxTime = timestamps.length > 0 ? Math.max(...timestamps) : Date.now();
    const durationHours = Math.round(((maxTime - minTime) / 3_600_000) * 10) / 10;

    // Collect all shared entities
    const allEntities = new Set<string>();
    c.forEach((item) => item.entities.forEach((e) => allEntities.add(e)));

    // Categorize media spectrum
    const official: NewsArticle[] = [];
    const commercial: NewsArticle[] = [];
    const global: NewsArticle[] = [];
    const independent: NewsArticle[] = [];

    const timeline: TimelineEventNode[] = clusterArticles.map((art) => {
      const { perspective, tier } = classifyMediaPerspective(art);
      if (perspective === 'official') official.push(art);
      else if (perspective === 'commercial') commercial.push(art);
      else if (perspective === 'global') global.push(art);
      else independent.push(art);

      return {
        time: art.publishedAt || '',
        formattedTime: formatArticleTime(art),
        sourceName: art.sourceName || '见微快讯',
        sourceTier: tier,
        title: art.title,
        articleId: art.id,
        summary: art.summary || '',
        perspective,
        url: art.sourceUrl,
      };
    });

    // Pick representative topic title (preferably from official or most comprehensive article)
    const topicTitle =
      official[0]?.title ||
      commercial[0]?.title ||
      clusterArticles[0]?.title ||
      `事件聚合专题 #${idx + 1}`;

    // Synthesize narrative focus
    const officialFocus = official.length > 0
      ? `权威通稿聚焦政策定调与事实界定（${official.length} 家官方渠道报道）`
      : '暂未监测到国家级权威通稿直接定调';

    const marketFocus = commercial.length > 0
      ? `商业媒体聚焦产业链影响、资本市场波动与行业演进（${commercial.length} 家主流媒体）`
      : '商业媒体侧重一般性事件转述';

    const globalFocus = global.length > 0
      ? `外媒与国际金融机构聚焦地缘宏观影响与跨国流动性（${global.length} 家国际信源）`
      : '暂无国际外媒直接交叉引述';

    return {
      id: `topic-${idx}-${minTime}`,
      topicTitle,
      articles: clusterArticles,
      timeSpan: {
        start: new Date(minTime).toISOString(),
        end: new Date(maxTime).toISOString(),
        durationHours,
      },
      sharedEntities: [...allEntities].slice(0, 6),
      mediaSpectrum: {
        official,
        commercial,
        global,
        independent,
      },
      timeline,
      narrativeSummary: {
        officialFocus,
        marketFocus,
        globalFocus,
      },
    };
  });

  const result = output
    .sort((a, b) => {
      const sizeDiff = b.articles.length - a.articles.length;
      if (sizeDiff !== 0) return sizeDiff;
      return Date.parse(b.timeSpan.end) - Date.parse(a.timeSpan.end);
    })
    .slice(0, maxClusters);
  cachedByLimit.set(cacheKey, { length: articles.length, clusters: result });
  return result;
}

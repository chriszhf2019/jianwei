import React, { useMemo } from 'react';
import { Eye, ArrowRight, BellRing, Tag, Star, CircleDot } from 'lucide-react';
import { NewsArticle, RadarKeyword } from '../../types';
import type { EventBundle } from '../../utils/decisionWorkflow';
import { parseArticleDate } from '../../utils/articleTime';
import { monitorHits } from '../../utils/monitorKeywords';
import { matchesNewsInterestGroups } from '../../utils/sectorTaxonomy';

const DAY_MS = 24 * 3600 * 1000;

function tsOf(article: NewsArticle): number {
  return (
    parseArticleDate(article.publishedAt || '') ??
    parseArticleDate(article.sourceDate || '') ??
    parseArticleDate(article.date || '') ??
    0
  );
}

function timeLabel(ts: number): string {
  if (!ts) return '';
  const date = new Date(ts);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return `今天 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function tagMatches(article: NewsArticle, tag: string): boolean {
  const normalized = tag.trim().toLowerCase();
  if (!normalized) return false;
  const fields = [article.category, ...(article.tags || [])]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());
  return fields.some(
    (field) => field === normalized || field.includes(normalized) || normalized.includes(field)
  );
}

interface FocusProgressItem {
  bundle: EventBundle;
  freshCount: number;
  lastTs: number;
  sourceCount: number;
  changed: boolean;
}

interface FocusProgressSectionProps {
  articles: NewsArticle[];
  bundles: EventBundle[];
  followedEventIds: string[];
  followedTags: string[];
  radarKeywords: RadarKeyword[];
  interestGroups: string[];
  onOpenEvent?: (eventId: string) => void;
  onOpenChanges: () => void;
  onSelectArticle: (article: NewsArticle) => void;
}

export const FocusProgressSection: React.FC<FocusProgressSectionProps> = ({
  articles,
  bundles,
  followedEventIds,
  followedTags,
  radarKeywords,
  interestGroups,
  onOpenEvent,
  onOpenChanges,
  onSelectArticle,
}) => {
  const since = useMemo(() => Date.now() - DAY_MS, []);
  const todayArticles = useMemo(() => articles.filter((article) => tsOf(article) >= since), [articles, since]);

  const followed = useMemo<FocusProgressItem[]>(
    () =>
      bundles
        .filter((bundle) => followedEventIds.includes(bundle.event.id))
        .map((bundle) => {
          const freshCount = bundle.articles.filter((article) => tsOf(article) >= since).length;
          const lastTs = Math.max(0, ...bundle.articles.map(tsOf));
          const sourceCount = new Set(bundle.articles.map((article) => article.sourceName).filter(Boolean)).size;
          return {
            bundle,
            freshCount,
            lastTs,
            sourceCount,
            changed: bundle.event.state === 'changed',
          };
        })
        .sort(
          (left, right) =>
            (right.freshCount > 0 ? 1 : 0) - (left.freshCount > 0 ? 1 : 0) || right.lastTs - left.lastTs
        )
        .slice(0, 5),
    [bundles, followedEventIds, since]
  );

  const freshFollowed = followed.filter((item) => item.freshCount > 0);

  const tagHits = useMemo(
    () =>
      followedTags
        .map((tag) => ({
          tag,
          count: todayArticles.filter((article) => tagMatches(article, tag)).length,
        }))
        .filter((item) => item.count > 0)
        .sort((left, right) => right.count - left.count)
        .slice(0, 6),
    [followedTags, todayArticles]
  );

  const radarHits = useMemo(
    () => todayArticles.filter((article) => monitorHits(article, radarKeywords).length > 0).length,
    [todayArticles, radarKeywords]
  );

  const interestHits = useMemo(
    () => (interestGroups.length > 0 ? todayArticles.filter((article) => matchesNewsInterestGroups(article, interestGroups)) : []),
    [todayArticles, interestGroups]
  );

  const nothingFollowed =
    followedEventIds.length === 0 && followedTags.length === 0 && radarKeywords.length === 0;

  return (
    <section
      id="focus-progress"
      aria-label="我关注的事情进展"
      className="mb-5 rounded-2xl border border-stone-300 bg-white overflow-hidden scroll-mt-24"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-l-4 border-[#E3120B] px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <Eye className="w-4 h-4 text-[#E3120B] shrink-0" />
          <h2 className="text-base sm:text-lg font-serif font-black text-stone-950">我关注的事情</h2>
          <span className="px-2 py-0.5 rounded bg-stone-100 border border-stone-200 font-mono text-[12.5px] text-stone-600">
            近 24 小时
            {freshFollowed.length > 0 ? ` · ${freshFollowed.length} 件有新进展` : ' · 暂无新进展'}
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenChanges}
          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-stone-50 px-2.5 py-1 text-[13px] font-serif font-bold text-stone-800 hover:border-stone-900"
        >
          打开看变化 <ArrowRight className="w-3 h-3" />
        </button>
      </div>

      {nothingFollowed ? (
        <div className="border-t border-stone-200 px-4 py-5 text-sm text-stone-600">
          还没有关注任何事件、标签或监控词。新用户可先走首页「三步开始」：选身份透镜 → 加 1–3 个关注词 → 听今日简报；也可以在资讯流点「关注」或在设置里加监控词。
        </div>
      ) : (
        <div className="border-t border-stone-200 grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-7 p-4 space-y-2">
            <div className="flex items-center justify-between text-[12.5px] font-mono text-stone-500">
              <span>关注的事件 · {followedEventIds.length} 件</span>
              <span>{freshFollowed.length > 0 ? `${freshFollowed.length} 件今天有更新` : '今天都还安静'}</span>
            </div>
            {followed.length === 0 ? (
              <p className="text-sm text-stone-500 py-2">
                关注的事件还在库里，今天的语料里暂时没有它们的新报道。
              </p>
            ) : (
              <ul className="space-y-1.5">
                {followed.map((item) => {
                  const { event } = item.bundle;
                  const fresh = item.freshCount > 0;
                  return (
                    <li key={event.id}>
                      <button
                        type="button"
                        onClick={() => {
                          if (onOpenEvent) onOpenEvent(event.id);
                          else if (item.bundle.articles[0]) onSelectArticle(item.bundle.articles[0]);
                        }}
                        className={`w-full text-left rounded-lg border px-3 py-2 transition-colors ${
                          fresh
                            ? 'border-amber-300 bg-amber-50/60 hover:border-amber-500'
                            : 'border-stone-200 bg-stone-50/60 hover:border-stone-400'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                          <CircleDot
                            className={`w-3 h-3 ${fresh ? 'text-amber-600' : 'text-stone-400'}`}
                          />
                          <span
                            className={`text-[12px] font-mono font-bold px-1.5 py-0.5 rounded ${
                              fresh ? 'bg-amber-200 text-amber-950' : 'bg-stone-200 text-stone-700'
                            }`}
                          >
                            {fresh ? `今天 ${item.freshCount} 篇新报道` : '今天无新进展'}
                          </span>
                          {item.changed && fresh && (
                            <span className="text-[12px] font-mono text-amber-800">事件有进展</span>
                          )}
                          <span className="ml-auto text-[12px] font-mono text-stone-500">
                            {item.sourceCount} 家来源 · 最新 {timeLabel(item.lastTs)}
                          </span>
                        </div>
                        <div className="text-sm font-serif font-bold text-stone-900 leading-snug line-clamp-2">
                          {event.canonicalTitle}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="lg:col-span-5 border-t lg:border-t-0 lg:border-l border-stone-200 p-4 space-y-3">
            <div>
              <div className="flex items-center gap-1.5 text-[12.5px] font-mono text-stone-500 mb-1.5">
                <Tag className="w-3 h-3" /> 关注的标签 · 今天
              </div>
              {tagHits.length === 0 ? (
                <p className="text-[13px] text-stone-500">
                  {followedTags.length > 0 ? '关注的标签今天没有新文章。' : '还没有关注标签。'}
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {tagHits.map(({ tag, count }) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-stone-50 px-2 py-0.5 text-[12.5px] font-mono text-stone-700"
                    >
                      #{tag}
                      <span className="text-[#E3120B] font-bold">{count}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-3 border-t border-stone-200">
              <div>
                <div className="flex items-center gap-1 text-[12.5px] font-mono text-stone-500">
                  <BellRing className="w-3 h-3" /> 监控词
                </div>
                <div className="mt-0.5 text-lg font-serif font-black text-stone-900 font-mono">{radarHits}</div>
                <div className="text-[12px] text-stone-500">条今日命中</div>
              </div>
              <div>
                <div className="flex items-center gap-1 text-[12.5px] font-mono text-stone-500">
                  <Star className="w-3 h-3" /> 我的领域
                </div>
                <div className="mt-0.5 text-lg font-serif font-black text-stone-900 font-mono">{interestHits.length}</div>
                <div className="text-[12px] text-stone-500">条今日相关</div>
              </div>
            </div>

            {interestHits.length > 0 && (
              <div className="space-y-1">
                {interestHits.slice(0, 2).map((article) => (
                  <button
                    key={article.id}
                    type="button"
                    onClick={() => onSelectArticle(article)}
                    className="block w-full text-left text-[13px] font-serif text-stone-700 leading-snug line-clamp-2 hover:text-[#E3120B]"
                  >
                    · {article.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};

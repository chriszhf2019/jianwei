import React, { useMemo } from 'react';
import { ArrowRight, MapPin } from 'lucide-react';
import type { NewsArticle, UserPersonaId } from '../../types';
import { articleSortTime } from '../../utils/articleTime';
import { detectSectors } from '../../utils/sectorTaxonomy';
import { inferDefaultRegionMentions, primaryRegionMention } from '../../utils/regionSemantics';
import { rankDailyEvents } from '../../utils/smartBrief';
import { buildWorldContinuity } from '../../utils/worldContinuity';

interface WorldTodayPanelProps {
  articles: NewsArticle[];
  personaId?: UserPersonaId;
  onOpenArticleById?: (articleId: string) => void;
  onGoRegion?: (target?: { region: string; sectorId: string }) => void;
}

interface RegionCard {
  region: string;
  count: number;
  sourceCount: number;
  sectorId: string | null;
  top: ReturnType<typeof rankDailyEvents>[number];
}

const REGION_ORDER = ['东亚', '北美', '西欧', '东南亚', '亚太', '拉美', '全球'];

const REGION_COLOR: Record<string, string> = {
  东亚: 'bg-red-50 text-red-900 border-red-200',
  北美: 'bg-sky-50 text-sky-900 border-sky-200',
  西欧: 'bg-violet-50 text-violet-900 border-violet-200',
  东南亚: 'bg-teal-50 text-teal-900 border-teal-200',
  亚太: 'bg-amber-50 text-amber-900 border-amber-200',
  拉美: 'bg-lime-50 text-lime-900 border-lime-200',
  全球: 'bg-stone-100 text-stone-800 border-stone-300',
};

function regionOf(article: NewsArticle): string {
  return (
    primaryRegionMention(article.regionMentions)?.region ||
    inferDefaultRegionMentions(article)[0]?.region ||
    '全球'
  );
}

function dominantSector(articles: NewsArticle[]): string | null {
  const counts = new Map<string, number>();
  articles.forEach((article) => {
    detectSectors(article).forEach((sectorId) => {
      counts.set(sectorId, (counts.get(sectorId) || 0) + 1);
    });
  });
  let best: string | null = null;
  let bestCount = 0;
  counts.forEach((count, sectorId) => {
    if (count > bestCount) {
      best = sectorId;
      bestCount = count;
    }
  });
  return best;
}

/**
 * 「今日世界」：先用人话讲清楚今天发生了几件事、集中在哪些地区，
 * 再把每个地区的证据收进卡片，点开直接进入该地区的深潜。
 * 口径基于站内语料与地区标注，不讲"全网"。
 */
export const WorldTodayPanel: React.FC<WorldTodayPanelProps> = ({
  articles,
  personaId,
  onOpenArticleById,
  onGoRegion,
}) => {
  const derived = useMemo(() => {
    if (articles.length === 0) return null;
    const dayStart = Date.now() - 24 * 60 * 60 * 1000;
    const todayArticles = articles.filter((article) => articleSortTime(article) >= dayStart);
    const useToday = todayArticles.length >= 6;
    const scopeArticles = useToday ? todayArticles : articles;

    const groups = new Map<string, NewsArticle[]>();
    scopeArticles.forEach((article) => {
      const region = regionOf(article);
      const list = groups.get(region);
      if (list) list.push(article);
      else groups.set(region, [article]);
    });

    const cards: RegionCard[] = [];
    groups.forEach((list, region) => {
      const ranked = rankDailyEvents(list, personaId, 1);
      const top = ranked[0];
      if (!top) return;
      const sources = new Set(list.map((article) => article.sourceName).filter(Boolean));
      cards.push({
        region,
        count: list.length,
        sourceCount: sources.size,
        sectorId: dominantSector(list),
        top,
      });
    });

    cards.sort((left, right) => {
      const byScore = right.top.score - left.top.score;
      if (byScore !== 0) return byScore;
      const byCount = right.count - left.count;
      if (byCount !== 0) return byCount;
      return REGION_ORDER.indexOf(left.region) - REGION_ORDER.indexOf(right.region);
    });

    return {
      windowLabel: useToday ? '近 24 小时' : '近窗语料',
      scopeCount: scopeArticles.length,
      regionCount: cards.length,
      cards: cards.slice(0, 4),
    };
  }, [articles, personaId]);

  const continuity = useMemo(() => buildWorldContinuity(articles), [articles]);

  if (!derived) return null;
  const { windowLabel, scopeCount, regionCount, cards } = derived;
  if (cards.length === 0) return null;

  const names = cards.map((card) => card.region);
  const listText =
    names.length <= 2 ? names.join(' 和 ') : `${names.slice(0, -1).join('、')} 和 ${names[names.length - 1]}`;

  return (
    <section
      aria-label="今日世界"
      className="overflow-hidden rounded-2xl border-2 border-stone-800 bg-white"
    >
      <div className="flex flex-col gap-2 border-b border-stone-200 bg-stone-950 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded border border-stone-700 bg-stone-900 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-stone-300">
            <MapPin className="h-3 w-3 text-[#38BDF8]" />
            今日世界
          </span>
          <span className="text-[10px] font-mono text-stone-400">
            {windowLabel} · {scopeCount} 条语料
          </span>
        </div>
        <h2 className="text-lg font-serif font-black leading-snug text-white sm:text-xl">
          {regionCount <= 1
            ? `今天的变化集中在${names[0] || '一处'}`
            : `${regionCount} 个地区有新变化，先看${listText}${regionCount > cards.length ? ' 等' : ''}`}
        </h2>
        <p className="max-w-3xl text-[11px] leading-relaxed text-stone-400">
          每张卡片是一件事：发生了什么、为什么重要，以及点进去能顺着地区继续查。数字是站内语料口径，不是全网热度。
        </p>
      </div>

      <div className="grid grid-cols-1 gap-px bg-stone-200 md:grid-cols-2">
        {cards.map((card) => {
          const colorCls = REGION_COLOR[card.region] || REGION_COLOR['全球'];
          return (
            <article key={card.region} className="flex flex-col gap-2 bg-white px-4 py-4 sm:px-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-serif font-bold ${colorCls}`}>
                  {card.region}
                </span>
                <span className="text-[10px] font-mono text-stone-500">
                  {card.count} 条 · {card.sourceCount} 个来源
                </span>
                {card.top.importance !== 'routine' && (
                  <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-serif font-bold text-red-900">
                    {card.top.importanceLabel}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => onOpenArticleById?.(card.top.article.id)}
                className="text-left font-serif text-[15px] font-black leading-snug text-stone-950 transition-colors hover:text-[#E3120B]"
              >
                {card.top.article.title}
              </button>

              <p className="line-clamp-3 text-xs leading-relaxed text-stone-700">
                <span className="font-serif font-bold text-stone-500">发生了什么：</span>
                {card.top.brief.whatChanged}
              </p>
              <p className="line-clamp-2 text-[11px] leading-relaxed text-stone-500">
                <span className="font-serif font-bold">为什么重要：</span>
                {card.top.brief.whyItMatters}
              </p>

              <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                {onGoRegion ? (
                  <button
                    type="button"
                    onClick={() =>
                      onGoRegion(
                        card.sectorId ? { region: card.region, sectorId: card.sectorId } : undefined
                      )
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-serif font-bold text-teal-800 hover:text-teal-950 hover:underline"
                  >
                    进入{card.region}深潜
                    <ArrowRight className="h-3 w-3" />
                  </button>
                ) : (
                  <span />
                )}
                {card.top.article.sourceUrl && (
                  <a
                    href={card.top.article.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[10px] text-stone-400 hover:text-stone-700"
                  >
                    查看原文
                  </a>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {continuity && (
        <div className="border-t border-stone-200 bg-[#FAF8F5] px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-xs font-serif font-black text-stone-900">变化追踪 · 有没有新事实</h3>
            <span className="text-[10px] text-stone-400">同一条新闻多几家转载，不算变化</span>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400">新事实</div>
              <div className="mt-1.5 space-y-2">
                {continuity.newFacts.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenArticleById?.(item.articleId)}
                    className="block w-full text-left"
                  >
                    <span className="flex items-start gap-1.5 text-[11px] leading-snug text-stone-900 hover:text-[#E3120B]">
                      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />
                      <span className="line-clamp-2 font-serif font-bold">{item.fact}</span>
                    </span>
                    <span className="ml-3 block truncate text-[10px] text-stone-500">
                      {item.title} · {item.sources} 个来源
                    </span>
                  </button>
                ))}
                {continuity.newFacts.length === 0 && (
                  <span className="text-[11px] leading-relaxed text-stone-400">
                    今天没有出现新的结构化事实。
                  </span>
                )}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400">相反证据</div>
              <div className="mt-1.5 space-y-2">
                {continuity.contested.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenArticleById?.(item.articleId)}
                    className="block w-full text-left"
                  >
                    <span className="flex items-start gap-1.5 text-[11px] leading-snug text-amber-950 hover:text-[#E3120B]">
                      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                      <span className="line-clamp-2 font-serif font-bold">{item.fact}</span>
                    </span>
                    <span className="ml-3 block truncate text-[10px] text-stone-500">
                      {item.title} · 与此前说法矛盾
                    </span>
                  </button>
                ))}
                {continuity.contested.length === 0 && (
                  <span className="text-[11px] leading-relaxed text-stone-400">
                    没有出现与此前矛盾的证据。
                  </span>
                )}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400">
                只多了报道{continuity.reportsOnlyTotal > 0 ? ` · ${continuity.reportsOnlyTotal} 条` : ''}
              </div>
              <div className="mt-1.5 space-y-1">
                {continuity.reportsOnly.map((thread) => (
                  <div key={thread.id} className="flex items-start gap-1.5 text-[11px] leading-snug text-stone-500">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-stone-300" />
                    <span className="line-clamp-1 min-w-0">{thread.title}</span>
                  </div>
                ))}
                {continuity.reportsOnlyTotal === 0 && (
                  <span className="text-[11px] leading-relaxed text-stone-400">
                    没有只有转载的线索。
                  </span>
                )}
                <p className="pt-0.5 text-[10px] leading-relaxed text-stone-400">
                  有新报道但没有新事实，归到这里，不充数。
                </p>
              </div>

              <div className="mt-3 border-t border-stone-200 pt-2">
                <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400">新面孔</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {continuity.newEntities.length > 0 ? (
                    continuity.newEntities.map((name) => (
                      <span
                        key={name}
                        className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-serif font-bold text-amber-900"
                      >
                        {name}
                      </span>
                    ))
                  ) : (
                    <span className="text-[11px] leading-relaxed text-stone-400">
                      今天没有首次出现的新主体。
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
          <p className="mt-3 text-[10px] font-mono text-stone-400">
            近 {continuity.windowHours} 小时 {continuity.todayCount} 条 vs 此前 {continuity.beforeCount} 条 ·
            事实取自 AI 一句话结论或七要素「发生了什么」，标题不计入
          </p>
        </div>
      )}
    </section>
  );
};

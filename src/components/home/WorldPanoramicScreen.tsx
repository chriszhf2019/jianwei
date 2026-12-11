import React, { useMemo, useState } from 'react';
import { Globe2, Flame, Layers, ArrowRight, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import { NewsArticle } from '../../types';
import { CANONICAL_CATEGORIES, getArticleCanonicalCategory, type CanonicalCategory } from '../../utils/categoryClassifier';
import { topHotWords } from '../../utils/todayBrief';
import { primaryMentionRegion } from '../../utils/mentionRegion';

interface WorldPanoramicScreenProps {
  articles: NewsArticle[];
  windowLabel: string;
  selectedCategory: string;
  selectedHotWord: string | null;
  onSelectCategory: (category: string) => void;
  onSelectHotWord: (word: string | null) => void;
  onSelectArticle: (article: NewsArticle) => void;
  onResetFilters: () => void;
}

const CATEGORY_BAR_COLOR: Record<CanonicalCategory, string> = {
  AI: 'bg-rose-500',
  财经: 'bg-emerald-500',
  科技: 'bg-sky-500',
  IT: 'bg-purple-500',
  教育: 'bg-amber-500',
};

export const WorldPanoramicScreen: React.FC<WorldPanoramicScreenProps> = ({
  articles,
  windowLabel,
  selectedCategory,
  selectedHotWord,
  onSelectCategory,
  onSelectHotWord,
  onSelectArticle,
  onResetFilters,
}) => {
  const [expanded, setExpanded] = useState(true);

  const stats = useMemo(() => {
    const counts = new Map<CanonicalCategory, number>();
    for (const cat of CANONICAL_CATEGORIES) counts.set(cat, 0);
    const sources = new Set<string>();
    const regionCounts = new Map<string, number>();

    for (const article of articles) {
      const cat = getArticleCanonicalCategory(article);
      counts.set(cat, (counts.get(cat) || 0) + 1);
      if (article.sourceName) sources.add(article.sourceName);
      const region = primaryMentionRegion(`${article.title || ''} ${article.summary || ''}`);
      if (region) regionCounts.set(region, (regionCounts.get(region) || 0) + 1);
    }

    const total = articles.length;
    const categoryRows = CANONICAL_CATEGORIES.map((cat) => {
      const count = counts.get(cat) || 0;
      const pct = total > 0 ? Math.round((count / total) * 100) : 0;
      return { cat, count, pct };
    }).sort((a, b) => b.count - a.count);

    const hotWords = topHotWords(articles, 10);
    const topRegions = Array.from(regionCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([region, count]) => ({ region, count }));

    // 挑选最具代表性的 4 条（有摘要且来源数多优先，同分保留时间顺序）
    const headlines = [...articles]
      .sort((a, b) => (b.sourceCount || 1) - (a.sourceCount || 1))
      .slice(0, 4);

    return {
      total,
      sourceCount: sources.size,
      categoryRows,
      hotWords,
      topRegions,
      headlines,
    };
  }, [articles]);

  const hasActiveFilter = selectedCategory !== '全部' || Boolean(selectedHotWord);

  return (
    <section
      aria-label="今日世界全景大屏"
      className="mb-5 rounded-2xl border-2 border-stone-900 bg-stone-950 text-stone-100 shadow-lg overflow-hidden"
    >
      {/* 顶部控制条 */}
      <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-stone-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#E3120B] text-white shrink-0">
            <Globe2 className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-serif font-black text-white tracking-tight">
                今日世界全景屏
              </h2>
              <span className="px-2 py-0.5 rounded bg-stone-800 border border-stone-700 font-mono text-[10px] text-emerald-400">
                {windowLabel} · {stats.total} 篇 · {stats.sourceCount} 个信源
              </span>
            </div>
            <p className="text-[11px] text-stone-400 truncate">
              一眼看清今天发生了哪些事、集中在哪个领域与热点；点击任意领域或热词即可在下方列出相关新闻并深挖。
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasActiveFilter && (
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-stone-800 hover:bg-stone-700 border border-stone-600 text-[11px] font-mono text-amber-300"
            >
              <RotateCcw className="w-3 h-3" />
              重置筛选
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-700 text-[11px] font-mono text-stone-300"
          >
            {expanded ? (
              <>
                收起大屏 <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                展开大屏 <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
          {/* 左列：哪个方面的事情（五大领域分布，点击直达筛选） */}
          <div className="lg:col-span-4 rounded-xl border border-stone-800 bg-stone-900/70 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-serif font-bold text-stone-200 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-sky-400" />
                今天主要集中在哪些方面
              </span>
              <span className="text-[10px] font-mono text-stone-500">点击筛选</span>
            </div>
            <div className="space-y-2">
              {stats.categoryRows.map(({ cat, count, pct }) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => onSelectCategory(active ? '全部' : cat)}
                    className={`w-full text-left rounded-lg px-2.5 py-1.5 transition-colors border ${
                      active
                        ? 'bg-stone-800 border-[#E3120B] ring-1 ring-[#E3120B]/40'
                        : 'bg-stone-950/60 border-stone-800 hover:border-stone-600'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-serif font-bold text-stone-100">{cat}</span>
                      <span className="font-mono text-[11px] text-stone-400">
                        {count} 篇 ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-stone-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${CATEGORY_BAR_COLOR[cat]}`}
                        style={{ width: `${Math.max(count > 0 ? 4 : 0, pct)}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 中列：今天的热点是什么 + 涉事地区 */}
          <div className="lg:col-span-4 rounded-xl border border-stone-800 bg-stone-900/70 p-4 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-serif font-bold text-stone-200 flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-amber-400" />
                  今日高频热点词
                </span>
                <span className="text-[10px] font-mono text-stone-500">点击列出相关新闻</span>
              </div>
              {stats.hotWords.length === 0 ? (
                <p className="text-xs text-stone-500">当前窗口暂无足够热词样本。</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {stats.hotWords.map(({ word, count }, idx) => {
                    const active = selectedHotWord === word;
                    return (
                      <button
                        key={word}
                        type="button"
                        onClick={() => onSelectHotWord(active ? null : word)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-mono transition-colors border ${
                          active
                            ? 'bg-[#E3120B] text-white border-red-400 font-bold'
                            : idx < 3
                              ? 'bg-amber-950/60 text-amber-200 border-amber-700/60 hover:bg-amber-900/70'
                              : 'bg-stone-950 text-stone-300 border-stone-700 hover:border-stone-500'
                        }`}
                      >
                        <span>#{word}</span>
                        <span className="text-[10px] opacity-75">×{count}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {stats.topRegions.length > 0 && (
              <div className="pt-3 border-t border-stone-800 space-y-2">
                <div className="text-[10px] font-mono text-stone-400">涉事地区焦点</div>
                <div className="flex flex-wrap gap-1.5">
                  {stats.topRegions.map(({ region, count }) => (
                    <button
                      key={region}
                      type="button"
                      onClick={() => onSelectHotWord(selectedHotWord === region ? null : region)}
                      className={`px-2 py-0.5 rounded font-mono text-[10px] border transition-colors ${
                        selectedHotWord === region
                          ? 'bg-emerald-500 text-stone-950 border-emerald-400 font-bold'
                          : 'bg-stone-950 text-stone-300 border-stone-800 hover:border-stone-600'
                      }`}
                    >
                      {region} · {count}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 右列：今天世界发生了哪些关键大事（直接点击深挖） */}
          <div className="lg:col-span-4 rounded-xl border border-stone-800 bg-stone-900/70 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-serif font-bold text-stone-200">
                今日焦点速览 · 点击直接深挖
              </span>
              <span className="text-[10px] font-mono text-stone-500">Top {stats.headlines.length}</span>
            </div>
            {stats.headlines.length === 0 ? (
              <p className="text-xs text-stone-500">当前时间窗暂无新闻。</p>
            ) : (
              <div className="space-y-2">
                {stats.headlines.map((article) => {
                  const cat = getArticleCanonicalCategory(article);
                  return (
                    <button
                      key={article.id}
                      type="button"
                      onClick={() => onSelectArticle(article)}
                      className="w-full text-left rounded-lg border border-stone-800 bg-stone-950/70 hover:border-stone-500 hover:bg-stone-900 px-3 py-2 transition-colors group"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-stone-800 text-stone-300">
                          {cat} · {article.sourceName}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-stone-500 group-hover:text-white transition-colors shrink-0" />
                      </div>
                      <div className="text-xs font-serif font-bold text-stone-100 line-clamp-2 leading-snug">
                        {article.title}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};

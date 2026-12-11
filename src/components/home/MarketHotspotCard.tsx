import React, { useMemo, useState } from 'react';
import { NewsArticle } from '../../types';
import { Flame, Search, RefreshCw, ArrowRight, Globe2 } from 'lucide-react';
import { rankHotspotArticles } from '../../utils/marketHotspot';
import { formatArticleTime } from '../../utils/articleTime';

interface MarketHotspotCardProps {
  /** 全部语料（用于按词检索，覆盖全球近窗报道） */
  articles: NewsArticle[];
  /** 今日热点候选词（由今日赛道/词频派生） */
  suggestions: string[];
  /** 用户兴趣领域，作为「为你推荐」候选 */
  interests?: string[];
  onSelectArticle: (article: NewsArticle) => void;
  onOpenRegion?: () => void;
}

/**
 * 市场热点（按需生成）：
 * 默认不直接展示统计结论；用户输入或选择一个热点词后，才从真实语料里排出最热 5 条。
 */
export const MarketHotspotCard: React.FC<MarketHotspotCardProps> = ({
  articles,
  suggestions,
  interests = [],
  onSelectArticle,
  onOpenRegion,
}) => {
  const [input, setInput] = useState('');
  const [activeKeyword, setActiveKeyword] = useState('');
  const [offset, setOffset] = useState(0);

  const chips = useMemo(() => {
    const pool = [...suggestions, ...interests.map((name) => `${name}`)];
    const unique: string[] = [];
    for (const item of pool) {
      const value = (item || '').trim();
      if (!value || unique.includes(value)) continue;
      unique.push(value);
    }
    if (unique.length <= 8) return unique;
    const rotated = unique.slice(offset % unique.length).concat(unique.slice(0, offset % unique.length));
    return rotated.slice(0, 8);
  }, [suggestions, interests, offset]);

  const picks = useMemo(
    () => (activeKeyword ? rankHotspotArticles(articles, activeKeyword, { limit: 5 }) : []),
    [articles, activeKeyword]
  );

  const submit = (keyword?: string) => {
    const value = (keyword ?? input).trim();
    if (!value) return;
    setActiveKeyword(value);
    setInput(value);
  };

  return (
    <div className="bg-white border-2 border-stone-900 rounded-2xl p-3.5 sm:p-4 shadow-sm font-sans">
      {/* 标题行 */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
        <span className="font-mono font-bold text-stone-500 uppercase tracking-wider bg-stone-100 px-2 py-0.5 rounded">
          <Flame className="mr-0.5 inline h-3 w-3 text-[#E3120B]" />
          市场热点
        </span>
        <span className="hidden text-stone-500 sm:inline">选一个词，取当下最热的 5 条</span>
        {onOpenRegion && (
          <button
            type="button"
            onClick={onOpenRegion}
            className="ml-auto inline-flex items-center gap-1 text-[11px] font-serif font-bold text-sky-700 hover:text-sky-900"
          >
            <Globe2 className="h-3 w-3" />
            <span className="sm:hidden">地区热点</span>
            <span className="hidden sm:inline">看今日全球地区热点</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* 输入 */}
      <form
        className="mt-2.5 flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="输入热点词，如 美联储 / 英伟达 / 中东"
            className="w-full rounded-xl border border-stone-300 bg-white py-2.5 pl-9 pr-3 text-base font-serif text-stone-900 placeholder:text-stone-400 focus:border-stone-900 focus:outline-none sm:py-2 sm:text-sm"
            aria-label="输入热点词"
          />
        </div>
        <button
          type="submit"
          disabled={!input.trim()}
          className="shrink-0 rounded-xl bg-[#E3120B] px-3.5 py-2 text-sm font-serif font-bold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-stone-300"
        >
          生成
        </button>
      </form>

      {/* 候选词 */}
      {chips.length > 0 && (
        <div className="no-scrollbar mt-2.5 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
          <span className="shrink-0 text-[11px] font-mono text-stone-400">
            <span className="sm:hidden">热词</span>
            <span className="hidden sm:inline">今日热词</span>
          </span>
          {chips.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => submit(chip)}
              className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-serif transition-colors ${
                activeKeyword === chip
                  ? 'border-stone-900 bg-stone-900 text-white'
                  : 'border-stone-300 bg-white text-stone-700 hover:border-stone-900 hover:bg-stone-50'
              }`}
            >
              {chip}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setOffset((prev) => prev + 8)}
            className="ml-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-stone-300 px-2 py-1 text-[11px] text-stone-500 hover:border-stone-500 hover:text-stone-800"
            title="换一批候选词"
          >
            <RefreshCw className="h-3 w-3" />
            换一批
          </button>
        </div>
      )}

      {/* 结果 */}
      {activeKeyword && (
        <div className="mt-3 border-t border-stone-200 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-serif font-black text-stone-900">
              「{activeKeyword}」最热 5 条
              <span className="ml-1.5 font-mono text-[10px] font-normal text-stone-400">
                {picks.length > 0 ? `实得 ${picks.length} 条` : '暂无匹配'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveKeyword('');
                setInput('');
              }}
              className="text-[11px] font-serif text-stone-500 hover:text-stone-900"
            >
              清除
            </button>
          </div>

          {picks.length > 0 ? (
            <ol className="mt-2 space-y-1.5">
              {picks.map((pick, index) => (
                <li key={pick.article.id}>
                  <button
                    type="button"
                    onClick={() => onSelectArticle(pick.article)}
                    className="group flex w-full items-start gap-2.5 rounded-xl border border-stone-200 bg-[#FAF8F5] px-3 py-2 text-left transition-colors hover:border-stone-900 hover:bg-white"
                  >
                    <span
                      className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-bold ${
                        index === 0 ? 'bg-[#E3120B] text-white' : 'bg-stone-200 text-stone-700'
                      }`}
                    >
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block line-clamp-2 text-sm font-serif font-bold leading-snug text-stone-950 group-hover:text-[#E3120B]">
                        {pick.article.title}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-stone-600">
                        {pick.article.oneSentenceVerdict || pick.article.summary}
                      </span>
                      <span className="mt-1 block font-mono text-[10px] text-stone-400">
                        {pick.article.sourceName || '来源未标明'} · {formatArticleTime(pick.article)} · {pick.reason}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
              站内语料里没有匹配「{activeKeyword}」的报道。换个更宽泛的词，或
              {onOpenRegion ? '打开「情报中心 · 地区深潜」看今天全球哪里在热。' : '换个时间范围再看。'}
            </div>
          )}

          <p className="mt-2 text-[10px] leading-relaxed text-stone-400">
            <span className="sm:hidden">口径：站内语料统计，同题已合并，不是全网热度。</span>
            <span className="hidden sm:inline">
              热度 = 独立信源数×3 + 同题篇数×2 + 标题/摘要命中 + 新鲜度；同题报道已合并。口径为站内语料统计，不是全网热度或市场真值。
            </span>
          </p>
        </div>
      )}
    </div>
  );
};

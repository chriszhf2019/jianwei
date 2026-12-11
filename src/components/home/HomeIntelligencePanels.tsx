import React, { useMemo, useState } from 'react';
import { BarChart3, ChevronDown, ChevronUp, Layers } from 'lucide-react';
import { NewsArticle } from '../../types';
import { filterRecentArticles } from '../../utils/articleTime';
import { StrategicMetricsBar } from '../intelligence/StrategicMetricsBar';
import { DynamicHeatTrendChart } from '../intelligence/DynamicHeatTrendChart';
import { DynamicSentimentTrendChart } from '../intelligence/DynamicSentimentTrendChart';
import { StrategicThreeTierCenter } from '../intelligence/StrategicThreeTierCenter';
import { FrequentPatternPanel } from '../intelligence/FrequentPatternPanel';

interface HomeIntelligencePanelsProps {
  articles: NewsArticle[];
  onSelectArticleTitle?: (title: string) => void;
  onOpenArticleById?: (articleId: string) => void;
  onOpenSignals?: () => void;
  onOpenSources?: () => void;
}

/**
 * 首页的「指标 + 趋势 + 结构」一整块：情报中心的主干内容直接铺在首页，
 * 不再要求用户先跳到另一个页面才看得到数据。
 */
export const HomeIntelligencePanels: React.FC<HomeIntelligencePanelsProps> = ({
  articles,
  onSelectArticleTitle,
  onOpenArticleById,
  onOpenSignals,
  onOpenSources,
}) => {
  const [structureOpen, setStructureOpen] = useState(false);
  const recent = useMemo(() => filterRecentArticles(articles, 7), [articles]);

  if (recent.length === 0) {
    return (
      <section
        aria-label="数据与结构"
        className="mb-6 rounded-2xl border border-stone-200 bg-white px-4 py-5 text-sm text-stone-500"
      >
        近 7 日暂无语料，趋势与结构面板会在有数据后自动出现。
      </section>
    );
  }

  return (
    <section aria-label="数据与结构" className="mb-6 space-y-3">
      <div className="flex items-end justify-between gap-3 border-b-2 border-stone-900 pb-2">
        <div>
          <h2 className="text-lg font-serif font-black text-stone-950 sm:text-xl flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-[#E3120B]" />
            数据与结构
          </h2>
          <p className="mt-0.5 text-xs text-stone-500">
            固定近 7 日 · 全部按<strong className="font-bold text-stone-700">发布时间</strong>统计（不是采集时间）· 图上点得进文章
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenSignals && (
            <button
              type="button"
              onClick={onOpenSignals}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-serif font-bold text-stone-700 hover:border-stone-900"
            >
              全部信号 →
            </button>
          )}
          {onOpenSources && (
            <button
              type="button"
              onClick={onOpenSources}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-serif font-bold text-stone-700 hover:border-stone-900"
            >
              来源健康 →
            </button>
          )}
        </div>
      </div>

      <StrategicMetricsBar
        articles={recent}
        onOpenAlerts={onOpenSignals}
        onOpenTrending={onOpenSignals}
        onOpenSectors={onOpenSignals}
        onOpenSources={onOpenSources}
      />

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <DynamicHeatTrendChart
          articles={recent}
          onOpenArticleById={onOpenArticleById}
          onSelectArticleTitle={onSelectArticleTitle}
        />
        <DynamicSentimentTrendChart
          articles={recent}
          onOpenArticleById={onOpenArticleById}
          onSelectArticleTitle={onSelectArticleTitle}
        />
      </div>

      <div className="rounded-xl border border-stone-200 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setStructureOpen((value) => !value)}
          aria-expanded={structureOpen}
          className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-stone-50"
        >
          <span className="flex items-center gap-2 text-sm font-serif font-bold text-stone-800">
            <Layers className="w-4 h-4 text-[#E3120B]" />
            深读结构：三层解读中心与高频模式
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-stone-500">
            {structureOpen ? '收起' : '展开'}
            {structureOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </span>
        </button>
        {structureOpen && (
          <div className="border-t border-stone-200 p-3 space-y-3">
            <StrategicThreeTierCenter
              articles={recent}
              onSelectArticleTitle={onSelectArticleTitle}
              onOpenArticleById={onOpenArticleById}
            />
            <FrequentPatternPanel articles={recent} />
          </div>
        )}
      </div>
    </section>
  );
};

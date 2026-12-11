import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Clock3,
  Database,
  ExternalLink,
  Filter,
  ListChecks,
  Newspaper,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { NewsArticle } from '../types';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { formatArticleTime } from '../utils/articleTime';
import { getArticleCanonicalCategory } from '../utils/categoryClassifier';
import { buildNewsRequestResult, type NewsRequestResult } from '../utils/newsRequest';

interface NewsRequestModalProps {
  isOpen: boolean;
  onClose: () => void;
  articles: NewsArticle[];
  onSelectArticle: (article: NewsArticle) => void;
}

const REQUEST_EXAMPLES = [
  '最近 3 天 AI 芯片供应链的新闻，5 条，重点看产能和出口管制',
  '本周财经新闻，3 条，关注利率和股市影响',
  '最近一周教育科技相关新闻，4 条，附来源',
];

function timeWindowLabel(days: number): string {
  if (days === 1) return '今天';
  return `最近 ${days} 天`;
}

export const NewsRequestModal: React.FC<NewsRequestModalProps> = ({
  isOpen,
  onClose,
  articles,
  onSelectArticle,
}) => {
  useEscapeClose(isOpen, onClose);
  const [prompt, setPrompt] = useState('');
  const [result, setResult] = useState<NewsRequestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleBuild = (value = prompt) => {
    const trimmed = value.trim();
    if (!trimmed) {
      setError('请先写清楚你想看的新闻主题、时间或数量。');
      setResult(null);
      return;
    }
    setError(null);
    setPrompt(trimmed);
    setResult(buildNewsRequestResult(articles, trimmed));
  };

  const openArticle = (article: NewsArticle) => {
    onSelectArticle(article);
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-3 pt-8 sm:p-6 sm:pt-12 bg-black/60 backdrop-blur-xs">
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -8 }}
            className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border-2 border-stone-900 bg-[#FAF8F5] shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-stone-300 bg-white px-4 py-4 sm:px-6">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 rounded-xl border border-red-200 bg-red-50 p-2 text-[#E3120B]">
                  <Newspaper className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-serif text-lg font-black text-stone-950 sm:text-xl">按需新闻</h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-stone-500">
                    说清主题、时间、数量和关注角度，从当前真实语料整理新闻包，不生成不存在的报道。
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-900"
                title="关闭"
                aria-label="关闭按需新闻"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto p-4 sm:p-6">
              <div className="rounded-xl border border-stone-300 bg-white p-3 sm:p-4">
                <label htmlFor="news-request-prompt" className="flex items-center gap-2 font-serif text-sm font-bold text-stone-800">
                  <Sparkles className="h-4 w-4 text-[#E3120B]" />
                  告诉见微你需要什么新闻
                </label>
                <textarea
                  id="news-request-prompt"
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                      event.preventDefault();
                      handleBuild();
                    }
                  }}
                  rows={3}
                  placeholder="例如：给我最近 3 天 AI 芯片供应链的新闻，5 条，重点看产能和出口管制，附来源。"
                  className="mt-2 w-full resize-y rounded-lg border border-stone-300 bg-stone-50 p-3 text-sm leading-relaxed text-stone-900 outline-hidden placeholder:text-stone-400 focus:border-stone-900 focus:bg-white"
                  autoFocus
                />
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {REQUEST_EXAMPLES.map((example) => (
                      <button
                        key={example}
                        type="button"
                        onClick={() => handleBuild(example)}
                        className="rounded-md border border-stone-200 bg-stone-50 px-2 py-1 text-left text-[10px] text-stone-500 transition-colors hover:border-stone-400 hover:text-stone-900"
                      >
                        {example}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleBuild()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-stone-900 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#E3120B]"
                  >
                    <Search className="h-3.5 w-3.5" />
                    整理新闻包
                  </button>
                </div>
                {error && <p className="mt-2 text-xs font-medium text-red-700">{error}</p>}
              </div>

              {!result ? (
                <div className="mt-6 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-stone-200 bg-white p-4">
                    <ListChecks className="h-5 w-5 text-[#E3120B]" />
                    <h3 className="mt-2 font-serif text-sm font-bold text-stone-900">先解析需求</h3>
                    <p className="mt-1 text-xs leading-relaxed text-stone-500">识别主题、时间窗、数量、分类和来源。</p>
                  </div>
                  <div className="rounded-xl border border-stone-200 bg-white p-4">
                    <Database className="h-5 w-5 text-emerald-600" />
                    <h3 className="mt-2 font-serif text-sm font-bold text-stone-900">只查真实语料</h3>
                    <p className="mt-1 text-xs leading-relaxed text-stone-500">从当前加载的新闻中筛选，保留原文和来源。</p>
                  </div>
                  <div className="rounded-xl border border-stone-200 bg-white p-4">
                    <ShieldCheck className="h-5 w-5 text-sky-600" />
                    <h3 className="mt-2 font-serif text-sm font-bold text-stone-900">找不到就说找不到</h3>
                    <p className="mt-1 text-xs leading-relaxed text-stone-500">不为了凑数量生成虚构新闻或伪造引文。</p>
                  </div>
                </div>
              ) : (
                <div className="mt-5 space-y-4">
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                    <Filter className="h-4 w-4 shrink-0 text-amber-700" />
                    <span className="font-bold">需求条件</span>
                    <span className="rounded border border-amber-200 bg-white/70 px-1.5 py-0.5">{timeWindowLabel(result.spec.days)}</span>
                    <span className="rounded border border-amber-200 bg-white/70 px-1.5 py-0.5">最多 {result.spec.count} 条</span>
                    {result.spec.category && <span className="rounded border border-amber-200 bg-white/70 px-1.5 py-0.5">{result.spec.category}</span>}
                    {result.spec.sourceNames.map((source) => (
                      <span key={source} className="rounded border border-amber-200 bg-white/70 px-1.5 py-0.5">来源：{source}</span>
                    ))}
                    {result.spec.terms.slice(0, 6).map((term) => (
                      <span key={term} className="rounded border border-amber-200 bg-white/70 px-1.5 py-0.5">词：{term}</span>
                    ))}
                  </div>

                  {result.notice && (
                    <div className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs leading-relaxed text-stone-600">
                      {result.notice}
                    </div>
                  )}

                  {result.items.length > 0 && (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2">
                        <div className="flex items-center gap-2 font-serif text-sm font-bold text-stone-900">
                          <Newspaper className="h-4 w-4 text-[#E3120B]" />
                          新闻包 · {result.items.length} 条
                        </div>
                        <span className="font-mono text-[10px] text-stone-400">
                          候选 {result.candidateCount} 条 · 来源 {result.sourceCounts.length} 个
                        </span>
                      </div>

                      <div className="grid gap-3 md:grid-cols-2">
                        {result.items.map((match, index) => {
                          const article = match.article;
                          const category = getArticleCanonicalCategory(article);
                          return (
                            <article
                              key={article.id}
                              className="group cursor-pointer rounded-xl border border-stone-200 bg-white p-3.5 transition-all hover:border-stone-500 hover:shadow-sm"
                              onClick={() => openArticle(article)}
                            >
                              <div className="flex items-center gap-2 text-[10px] text-stone-500">
                                <span className="font-mono text-stone-400">{String(index + 1).padStart(2, '0')}</span>
                                <span className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 font-bold">{category}</span>
                                <span className="inline-flex items-center gap-1"><Clock3 className="h-3 w-3" />{formatArticleTime(article)}</span>
                              </div>
                              <h3 className="mt-2 line-clamp-2 font-serif text-sm font-bold leading-snug text-stone-950 group-hover:text-[#E3120B]">
                                {article.title}
                              </h3>
                              <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-stone-600">
                                {article.summary || article.subtitle || '当前条目只有标题，打开原文核对完整内容。'}
                              </p>
                              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                {match.reasons.map((reason) => (
                                  <span key={reason} className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-800">{reason}</span>
                                ))}
                                {match.article.sourceName && (
                                  <span className="text-[10px] text-stone-400">{match.article.sourceName}</span>
                                )}
                              </div>
                              <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-2 text-[10px] text-stone-400">
                                <span>{match.matchedTerms.length > 0 ? `命中：${match.matchedTerms.slice(0, 3).join(' · ')}` : '符合时间范围'}</span>
                                <span className="inline-flex items-center gap-1 font-bold text-stone-600 group-hover:text-[#E3120B]">
                                  打开解读 <ArrowRight className="h-3 w-3" />
                                </span>
                              </div>
                              {article.sourceUrl && (
                                <a
                                  href={article.sourceUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={(event) => event.stopPropagation()}
                                  className="mt-1 inline-flex items-center gap-1 text-[10px] text-sky-700 hover:underline"
                                >
                                  查看原文 <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </article>
                          );
                        })}
                      </div>

                      <div className="rounded-xl border border-stone-200 bg-white p-3 text-xs text-stone-600">
                        <span className="font-serif font-bold text-stone-900">新闻包口径：</span>
                        当前结果只由真实语料筛选而来；AI 解读是分析材料，不代表事实已被独立核验。需要更窄的结果时，可以继续补充主题、来源或时间范围。
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-stone-200 bg-stone-100 px-4 py-2 text-[10px] text-stone-500 sm:px-6">
              <span className="inline-flex items-center gap-1.5">
                <Database className="h-3 w-3 text-emerald-600" />
                当前可见语料 {articles.length} 篇
              </span>
              <span className="font-mono">⌘/Ctrl + Enter 生成</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};


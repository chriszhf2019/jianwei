import React, { useEffect, useMemo, useState } from 'react';
import type { KnowledgeItem, NewsArticle } from '../../types';
import {
  ArrowRight,
  BookOpen,
  Bookmark,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  FileSearch,
  GitMerge,
  Layers3,
  ShieldCheck,
  Sparkles,
  Target,
} from 'lucide-react';
import { formatArticleTime } from '../../utils/articleTime';
import {
  buildPersonalInferenceSeeds,
  derivePersonalInference,
  personalRelationLabel,
} from '../../utils/personalInference';
import { KeyTermHighlight } from '../common/KeyTermHighlight';

interface ButterflyRoundtablePanelProps {
  knowledgeItems: KnowledgeItem[];
  bookmarkedArticles: NewsArticle[];
  articles: NewsArticle[];
  onOpenNews?: () => void;
  onOpenArticleById?: (articleId: string) => void;
  onOpenArticleWithTab?: (
    article: NewsArticle,
    tab?: import('../../types').CognitiveDetailTab
  ) => void;
  onOpenTermExplain?: (term: string) => void;
  onUpdateKnowledge?: (id: string, updates: Partial<KnowledgeItem>) => void;
}

function EvidenceBadge({ status, label }: { status: string; label: string }) {
  // status 取自共享证据轴（verified / corroborated / single-source），配色与首页字母档同族
  const className = status === 'verified'
    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
    : status === 'corroborated'
      ? 'border-sky-300 bg-sky-50 text-sky-800'
      : 'border-amber-300 bg-amber-50 text-amber-900';
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono font-bold ${className}`}>
      <ShieldCheck className="h-3 w-3" />
      {label}
    </span>
  );
}

export const ButterflyRoundtablePanel: React.FC<ButterflyRoundtablePanelProps> = ({
  knowledgeItems,
  bookmarkedArticles,
  articles,
  onOpenNews,
  onOpenArticleById,
  onOpenArticleWithTab,
  onOpenTermExplain,
  onUpdateKnowledge,
}) => {
  const seeds = useMemo(
    () => buildPersonalInferenceSeeds(knowledgeItems, bookmarkedArticles, articles),
    [knowledgeItems, bookmarkedArticles, articles]
  );
  const [selectedSeedId, setSelectedSeedId] = useState('');
  const [savedSeedId, setSavedSeedId] = useState('');

  useEffect(() => {
    setSelectedSeedId((current) => (
      seeds.some((seed) => seed.id === current) ? current : seeds[0]?.id || ''
    ));
  }, [seeds]);

  useEffect(() => {
    setSavedSeedId('');
  }, [selectedSeedId]);

  const activeSeed = seeds.find((seed) => seed.id === selectedSeedId) || seeds[0];
  const inference = useMemo(
    () => activeSeed
      ? derivePersonalInference(activeSeed, articles)
      : { links: [], questions: [] },
    [activeSeed, articles]
  );

  const handleSaveQuestions = () => {
    if (!activeSeed?.knowledge || !onUpdateKnowledge) return;
    const date = new Date().toLocaleDateString('zh-CN');
    const block = [
      `【个人推演 ${date}】`,
      ...inference.questions.map((question) => `- ${question}`),
    ].join('\n');
    const previous = activeSeed.knowledge.personalNote?.trim();
    onUpdateKnowledge(activeSeed.knowledge.id, {
      personalNote: previous ? `${previous}\n\n${block}` : block,
    });
    setSavedSeedId(activeSeed.id);
  };

  if (seeds.length === 0) {
    return (
      <section className="rounded-2xl border-2 border-stone-800 bg-white overflow-hidden">
        <div className="border-b border-stone-200 bg-stone-950 px-5 py-5 text-white sm:px-7">
          <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.16em] text-stone-400">
            <GitMerge className="h-4 w-4 text-amber-400" />
            个人材料推演
          </div>
          <h2 className="mt-1 text-xl font-serif font-black sm:text-2xl">先积累个人材料，再做跨文章推演</h2>
          <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-stone-300 sm:text-sm">
            本页只使用你的收藏文章和知识库条目。没有个人材料时不会套用编辑情景，也不会生成虚构专家或概率。
          </p>
        </div>
        <div className="px-5 py-10 text-center sm:px-7">
          <Bookmark className="mx-auto h-8 w-8 text-stone-400" />
          <p className="mt-3 text-sm font-serif font-bold text-stone-900">当前还没有可用于推演的材料</p>
          <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-stone-500">
            先打开一篇新闻并收藏，或沉淀到知识库。之后这里会按共同主体、标签和机制列出可解释的关联。
          </p>
          <div className="mt-5 flex flex-col items-center justify-center gap-2 sm:flex-row">
            {onOpenNews && (
              <button
                type="button"
                onClick={onOpenNews}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#E3120B] px-4 py-2.5 text-xs font-serif font-bold text-white hover:bg-red-700 sm:w-auto"
              >
                先看今日新闻
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  const knowledgeSeed = activeSeed?.origin === 'knowledge';
  const topLink = inference.links[0];

  return (
    <div className="space-y-6 font-sans text-stone-900">
      <section className="overflow-hidden rounded-2xl border-2 border-stone-800 bg-white">
        <div className="bg-stone-950 px-5 py-5 text-white sm:px-7">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.16em] text-stone-400">
                <GitMerge className="h-4 w-4 text-amber-400" />
                做判断 · 更多 · 个人材料推演
              </div>
              <h1 className="mt-1 text-2xl font-serif font-black tracking-tight sm:text-3xl">变化会沿我的材料传到哪里</h1>
              <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-stone-300 sm:text-sm">
                先选一条个人材料，再查看当前语料中能解释的关联与待核验问题。关联是检索线索，不是因果证明。
              </p>
            </div>
            <div className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-stone-700 bg-stone-700 text-center">
              <div className="bg-stone-900 px-3 py-2">
                <span className="block text-[10px] text-stone-400">个人材料</span>
                <span className="font-mono text-base font-bold">{seeds.length}</span>
              </div>
              <div className="bg-stone-900 px-3 py-2">
                <span className="block text-[10px] text-stone-400">当前关联</span>
                <span className="font-mono text-base font-bold text-amber-300">{inference.links.length}</span>
              </div>
              <div className="bg-stone-900 px-3 py-2">
                <span className="block text-[10px] text-stone-400">待核验问题</span>
                <span className="font-mono text-base font-bold text-sky-300">{inference.questions.length}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto border-b border-stone-200 bg-stone-50 px-3 py-3 no-scrollbar sm:px-5">
          {seeds.map((seed) => {
            const selected = seed.id === activeSeed?.id;
            return (
              <button
                key={seed.id}
                type="button"
                onClick={() => setSelectedSeedId(seed.id)}
                aria-pressed={selected}
                className={`min-w-[13rem] max-w-[18rem] shrink-0 rounded-xl border p-3 text-left transition-colors ${
                  selected
                    ? 'border-stone-900 bg-stone-900 text-white'
                    : 'border-stone-300 bg-white text-stone-800 hover:border-stone-500'
                }`}
              >
                <span className="flex items-center gap-1.5 text-[10px] font-mono">
                  {seed.origin === 'knowledge'
                    ? <BookOpen className={`h-3.5 w-3.5 ${selected ? 'text-amber-300' : 'text-emerald-700'}`} />
                    : <Bookmark className={`h-3.5 w-3.5 ${selected ? 'text-amber-300' : 'text-[#E3120B]'}`} />}
                  {seed.origin === 'knowledge' ? '知识库' : '收藏'} · {seed.category}
                </span>
                <span className="mt-1.5 line-clamp-2 block text-xs font-serif font-bold leading-snug">{seed.title}</span>
              </button>
            );
          })}
        </div>

        {activeSeed && (
          <div className="grid gap-0 lg:grid-cols-[minmax(0,1.1fr)_minmax(18rem,0.9fr)]">
            <div className="border-b border-stone-200 px-5 py-5 lg:border-b-0 lg:border-r sm:px-7">
              <div className="flex flex-wrap items-center gap-2 text-[10px] text-stone-500">
                <span className="rounded border border-stone-300 bg-stone-50 px-1.5 py-0.5 font-mono font-bold">
                  {knowledgeSeed ? '知识条目' : '收藏文章'}
                </span>
                <span>{activeSeed.category}</span>
                {activeSeed.createdAt && <span>· {activeSeed.createdAt.slice(0, 10)}</span>}
              </div>
              <h2 className="mt-2 text-lg font-serif font-black leading-snug sm:text-xl">
                <KeyTermHighlight text={activeSeed.title} onOpenTermExplain={onOpenTermExplain} />
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-stone-700">{activeSeed.verdict}</p>
              {activeSeed.tags.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {activeSeed.tags.map((tag) => (
                    <span key={tag} className="rounded border border-stone-200 bg-stone-50 px-2 py-0.5 text-[10px] text-stone-600">
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
              {activeSeed.articleId && onOpenArticleById && (
                <button
                  type="button"
                  onClick={() => onOpenArticleById(activeSeed.articleId!)}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-[11px] font-serif font-bold text-stone-800 hover:border-stone-900"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  核对原始文章
                </button>
              )}
            </div>

            <div className="bg-[#FAF8F5] px-5 py-5 sm:px-7">
              <div className="flex items-center gap-2 text-xs font-serif font-bold text-stone-900">
                <Target className="h-4 w-4 text-[#E3120B]" />
                这条材料现在能推出什么
              </div>
              {topLink ? (
                <>
                  <p className="mt-2 text-xs leading-relaxed text-stone-600">
                    当前最明确的关联来自「{personalRelationLabel(topLink.relation)}」，依据是{topLink.reasons[0]}。
                    这只能说明值得继续核对，不能直接推出影响方向。
                  </p>
                  <div className="mt-3 rounded-lg border border-stone-300 bg-white p-3">
                    <p className="text-[10px] font-mono font-bold text-stone-500">首要待核验线索</p>
                    <button
                      type="button"
                      onClick={() => onOpenArticleById?.(topLink.article.id)}
                      className="mt-1 block text-left text-sm font-serif font-bold leading-snug text-stone-950 hover:text-[#E3120B]"
                    >
                      {topLink.article.title}
                    </button>
                    <p className="mt-1 text-[11px] leading-relaxed text-stone-600">{topLink.reasons.join(' · ')}</p>
                  </div>
                </>
              ) : (
                <p className="mt-2 text-xs leading-relaxed text-stone-600">
                  当前语料没有找到明确的共同主体、标签或机制。可以补充一篇上下游材料，或回到原文继续核对。
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(20rem,0.8fr)]">
        <section className="overflow-hidden rounded-2xl border border-stone-300 bg-white">
          <div className="flex items-center justify-between gap-3 border-b border-stone-200 px-5 py-4">
            <div>
              <h2 className="flex items-center gap-2 text-base font-serif font-black text-stone-950">
                <Layers3 className="h-4 w-4 text-[#E3120B]" />
                可解释的个人材料关联
              </h2>
              <p className="mt-0.5 text-[11px] text-stone-500">按共同主体、机制、标签与事件相似度排序；不展示未经校准的概率。</p>
            </div>
            <span className="rounded bg-stone-900 px-2 py-1 text-[10px] font-mono font-bold text-white">
              {inference.links.length} 条
            </span>
          </div>

          {inference.links.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <FileSearch className="mx-auto h-7 w-7 text-stone-400" />
              <p className="mt-2 text-sm font-serif font-bold text-stone-900">没有找到可解释的跨文章关联</p>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-stone-500">
                系统不会为了填满页面而扩大匹配范围。补充同一主体、产业链位置或机制标签后，关联会更有意义。
              </p>
            </div>
          ) : (
            <div className="divide-y divide-stone-200">
              {inference.links.map((link, index) => (
                <article key={link.article.id} className="px-5 py-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded bg-stone-900 font-mono text-[10px] font-bold text-white">
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-stone-500">
                        <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-serif font-bold text-amber-900">
                          {personalRelationLabel(link.relation)}
                        </span>
                        <EvidenceBadge status={link.evidenceStatus} label={link.evidenceLabel} />
                        <span>{link.article.sourceName || '来源未登记'}</span>
                        <span>· {formatArticleTime(link.article)}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenArticleById?.(link.article.id)}
                        className="mt-1.5 block text-left text-sm font-serif font-bold leading-snug text-stone-900 hover:text-[#E3120B]"
                      >
                        {link.article.title}
                      </button>
                      <p className="mt-1 text-[11px] leading-relaxed text-stone-600">{link.reasons.join(' · ')}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenArticleById?.(link.article.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-[10px] font-serif font-bold text-stone-700 hover:border-stone-900"
                        >
                          <FileSearch className="h-3 w-3" />
                          核对证据
                        </button>
                        {onOpenArticleWithTab && (
                          <button
                            type="button"
                            onClick={() => onOpenArticleWithTab(link.article, 'forecast_arena')}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[10px] font-serif font-bold text-red-800 hover:border-red-400"
                          >
                            <Sparkles className="h-3 w-3" />
                            转为可证伪预测
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border-2 border-stone-800 bg-stone-950 p-5 text-white sm:p-6">
          <div className="flex items-start justify-between gap-3 border-b border-stone-800 pb-4">
            <div>
              <h2 className="flex items-center gap-2 text-base font-serif font-black text-white">
                <ClipboardList className="h-4 w-4 text-amber-400" />
                下一步要核验什么
              </h2>
              <p className="mt-0.5 text-[11px] leading-relaxed text-stone-400">这些问题用于把“好像有关”推进到可证伪判断。</p>
            </div>
            <span className="rounded bg-stone-800 px-2 py-1 font-mono text-[10px] text-stone-300">问题清单</span>
          </div>

          <ol className="mt-4 space-y-3">
            {inference.questions.map((question, index) => (
              <li key={question} className="flex items-start gap-2.5 text-xs leading-relaxed text-stone-200">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded bg-stone-800 font-mono text-[10px] font-bold text-amber-300">
                  {index + 1}
                </span>
                <span>{question}</span>
              </li>
            ))}
          </ol>

          <div className="mt-5 space-y-2 border-t border-stone-800 pt-4">
            {activeSeed?.knowledge && onUpdateKnowledge && (
              <button
                type="button"
                onClick={handleSaveQuestions}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-stone-100 px-3 py-2 text-[11px] font-serif font-bold text-stone-950 hover:bg-white"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                {savedSeedId === activeSeed.id ? '问题已写入知识条目' : '把问题写入知识条目'}
              </button>
            )}
            {topLink && onOpenArticleWithTab && (
              <button
                type="button"
                onClick={() => onOpenArticleWithTab(topLink.article, 'forecast_arena')}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#E3120B] px-3 py-2 text-[11px] font-serif font-bold text-white hover:bg-red-700"
              >
                为首要线索建立预测
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </section>
      </div>

      <div className="flex items-start gap-2 rounded-xl border border-stone-300 bg-stone-50 px-4 py-3 text-[11px] leading-relaxed text-stone-600">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-stone-500" />
        <span>
          方法边界：关联来自共同实体、关系标签、主题标签与标题相似度；独立来源数只描述当前语料的可追溯性。
          共现不等于因果，来源数量也不等于事实为真。个人推演与情报中心的近期语料情景推演分开计算。
        </span>
      </div>
    </div>
  );
};
